import { Draft } from "../model/history";
import type { Project } from "../model/types";
import { deleteAuto, duplicateAuto, isGone, listAutos, loadAuto, restoreAuto, saveAuto, type Refused, type Store } from "../store/library";
import { freshProject, openAuto, sameAuto } from "./session";

/** How a save went. `note`: what to say, when another tab had changed the auto too. */
export type Saved = { ok: true; note?: string } | Refused;
/** A deleted auto, for as long as it can be brought back. */
export interface Gone { auto: Project; wasOpen: boolean }

/**
 * The auto this tab has open, and its way into storage and out. Whatever leaves it stores its edits first, and gives null and stays when that fails.
 * Another tab may have the same auto open: neither writes over what the other saved.
 */
export class Desk {
  readonly draft: Draft<Project>;
  /** Edited since it was last stored. Whoever edits the draft sets this. */
  dirty = false;
  private base: string | null; // its text as it was opened or last stored here; null if it never was
  constructor(private st: Store, open: { project: Project; base: string | null }, private told: (r: Saved) => void = () => {}) {
    this.draft = new Draft(open.project, sameAuto);
    this.base = open.base;
  }
  get auto(): Project { return this.draft.shown; }

  save(): Saved {
    const { auto: p, base } = this, r = saveAuto(this.st, p, base);
    this.dirty = !r.ok;
    let out: Saved = r.ok ? { ok: true } : r;
    if (r.ok) {
      const { id, name } = r.project;
      this.base = r.text;
      if (id !== p.id) {
        out = { ok: true, note: `${this.changed(p, base)}, so your version is saved as a new auto, "${name}"` };
        this.draft.each(q => ({ ...q, id, name }));
      }
    }
    this.told(out);
    return out;
  }
  leave(): boolean { return !this.dirty || this.save().ok; }

  open(id: string): ReturnType<typeof openAuto> | null {
    if (!this.leave()) return null;
    const r = openAuto(this.st, id);
    if (r.opened) this.put(r.project, r.base);
    return r;
  }
  /** A new auto of the same alliance. It is stored once it is edited. */
  fresh(): Project | null {
    if (!this.leave()) return null;
    this.put(freshProject(this.st, this.auto.alliance), null);
    return this.auto;
  }
  duplicate(id: string): { reason?: string } | null {
    if (!this.leave()) return null;
    const r = duplicateAuto(this.st, id);
    if (r.ok) this.put(r.project, r.text);
    return r.ok ? {} : { reason: r.reason };
  }

  /** In place of the open auto, another one opens before it is deleted. */
  remove(id: string): { gone?: Gone; reason?: string } | null {
    const wasOpen = id === this.auto.id;
    if (wasOpen) {
      if (!this.leave()) return null;
      if (id === this.auto.id) this.openOther(); // or the save just gave it a new id
    }
    const r = deleteAuto(this.st, id);
    if (r.ok) return { gone: { auto: r.auto, wasOpen } };
    if (wasOpen) this.open(id);
    return { reason: r.reason };
  }
  /** Brings a deleted auto back, and opens it if it was open. */
  restore({ auto, wasOpen }: Gone): Saved {
    const r = restoreAuto(this.st, auto);
    if (!r.ok) return r;
    const { id, name } = r.project;
    if (wasOpen) this.open(id);
    return { ok: true, ...(name !== auto.name && { note: `Restored as "${name}", because another auto is now called "${auto.name}"` }) };
  }

  /** Follows what another tab did to this auto, unless there are edits here: then the save decides. Null when there is nothing to say. */
  catchUp(): { note: string; gone?: Gone } | null {
    const { auto: was, base } = this, now = loadAuto(this.st, was.id);
    if (this.dirty || base === null || JSON.stringify(now) === base) return null;
    if (isGone(this.st, was.id)) {
      this.openOther();
      return { note: this.changed(was, base), gone: { auto: JSON.parse(base) as Project, wasOpen: true } };
    }
    const r = openAuto(this.st, was.id);
    if (!r.opened) return null;
    const note = this.changed(was, base);
    this.base = r.base;
    if (sameAuto(was, r.project)) return null;
    this.draft.push(() => r.project); // so undo has the way back
    return { note: r.project.name === was.name ? `${note}, so this is the newer version` : note };
  }

  /** What another tab did to an auto that this one knew as `base`. */
  private changed({ id, name }: Project, base: string | null): string {
    const was = base === null ? name : (JSON.parse(base) as Project).name, now = loadAuto(this.st, id);
    return `"${was}" was ${isGone(this.st, id) ? "deleted" : now && now.name !== was ? `renamed to "${now.name}"` : "changed"} in another tab`;
  }
  /** The newest of the others that opens, or else a new one. Nothing here is left to store. */
  private openOther(): void {
    const { id, alliance } = this.auto;
    for (const a of listAutos(this.st)) {
      const r = a.id === id ? null : openAuto(this.st, a.id);
      if (r?.opened) return this.put(r.project, r.base);
    }
    this.put(freshProject(this.st, alliance), null);
  }
  private put(p: Project, base: string | null): void {
    this.draft.reset(p);
    this.base = base;
    this.dirty = false;
  }
}
