import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { MAX_BYTES, TOO_BIG } from "../share/autoFile";
import { Icon } from "./Icon";
import { combo } from "./platform";
import { Button, Key } from "./ui";
import { useSession } from "./useSession";

const TYPES = [".json", ".java", ".txt", ".md"];

/** Takes an auto from a pasted text or a file. A text that can't be imported stays, with the reason. */
export function ImportSheet({ onClose }: { onClose: () => void }) {
  const { importAuto } = useSession();
  const [text, setText] = useState(""), [why, setWhy] = useState<string | null>(null), [over, setOver] = useState(false);
  const sheet = useRef<HTMLDialogElement>(null), area = useRef<HTMLTextAreaElement>(null), file = useRef<HTMLInputElement>(null);
  const reading = useRef(0); // the last file asked for: a slow one mustn't come in after another, or after the sheet is closed

  useLayoutEffect(() => { if (!sheet.current!.open) sheet.current!.showModal(); area.current!.focus(); }, []);
  useEffect(() => () => { reading.current++; }, []);

  const take = (t: string) => { const no = importAuto(t); if (!no) return sheet.current!.close(); /* which gives the focus back */ setWhy(no); area.current!.focus(); };
  const readFiles = async (files: FileList) => {
    const f = files[0], mine = ++reading.current;
    if (!f) return setWhy("That isn't a file. Drop a .kautos.json or .java file, or paste its text");
    if (files.length > 1) return setWhy("Import one file at a time");
    if (!TYPES.some(t => f.name.toLowerCase().endsWith(t))) return setWhy(`"${f.name}" isn't an auto. Choose a .kautos.json file, or a .java file from KAutos`);
    if (f.size > MAX_BYTES) return setWhy(TOO_BIG);
    try {
      const t = await f.text();
      if (mine !== reading.current) return;
      setText(t);
      take(t);
    } catch { if (mine === reading.current) setWhy(`"${f.name}" couldn't be read`); }
  };
  const onDrag = (e: DragEvent) => { e.preventDefault(); /* the browser would open the file instead */ setOver(e.type === "dragover"); };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.repeat || !text.trim()) return;
    e.preventDefault();
    take(text);
  };
  return (
    <dialog ref={sheet} className={over ? "sheet small over" : "sheet small"} aria-label="Import an auto" onClose={onClose} onKeyDown={onKeyDown} data-overlay
      onDragOver={onDrag} onDragLeave={onDrag} onDrop={e => { onDrag(e); void readFiles(e.dataTransfer.files); }}>
      <div className="sh-h">
        <Icon name="import" /><h2>Import an auto</h2>
        <Button className="ghost icon" aria-label="Close" title="Close" onClick={() => sheet.current!.close()}><Icon name="x" /></Button>
      </div>
      <textarea ref={area} className="text" aria-label="The auto's text" aria-invalid={!!why} aria-describedby="import-why" placeholder={"Paste a coding agent's reply or an auto's text, or drop a .kautos.json or .java file"} value={text}
        onChange={e => { setText(e.target.value); setWhy(null); }} spellCheck={false} autoComplete="off" />
      <p id="import-why" className={why ? "sh-err" : undefined} role="alert">{why && <><Icon name="alert" /><span>{why}</span></>}</p>
      <div className="sh-f">
        <span className="muted">Opens as a new auto. Your other autos stay as they are</span>
        <input ref={file} type="file" accept={TYPES.join()} hidden onChange={e => { const { files } = e.target; if (files?.length) void readFiles(files).finally(() => { if (file.current) file.current.value = ""; /* so the same file can be chosen again */ }); }} />
        <Button className="lg" onClick={() => file.current!.click()}><Icon name="file" />Choose file</Button>
        <Button className="primary lg" disabled={!text.trim()} onClick={() => take(text)}>Import<Key>{combo("↵")}</Key></Button>
      </div>
    </dialog>
  );
}
