import { Component, type ReactNode } from "react";
import { KEYS } from "../store/library";

/** In place of the app when drawing it fails. What failed may be anything the app uses, so this uses none of it but the storage keys and the styles. */
export class Crash extends Component<{ children: ReactNode }, { crashed: boolean; unsaved: boolean; nothing: boolean }> {
  state = { crashed: false, unsaved: false, nothing: false };
  /** What the app said of its last save is still on the page here. */
  static getDerivedStateFromError() { return { crashed: true, unsaved: (document.querySelector(".save")?.textContent ?? "Saved") !== "Saved" }; }

  render() {
    const { crashed, unsaved, nothing } = this.state;
    if (!crashed) return this.props.children;
    const copy = () => {
      let text: string | null = null;
      try { text = localStorage.getItem(KEYS.autos); } catch { /* storage is blocked */ }
      this.setState({ nothing: text === null });
      if (text === null) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([text]));
      a.download = "saved-autos.json";
      a.click();
    };
    const fresh = () => { try { localStorage.removeItem(KEYS.open); } catch { /* then none is remembered */ } location.reload(); };
    return (
      <div className="crash" role="alert">
        <h1>KAutos stopped working</h1>
        <p>{nothing ? "No saved autos were found in this browser. Reload the page to try again."
          : `${unsaved ? "Your last change may not have been saved. Any autos saved before it are" : "Any autos you saved are"} still stored in this browser. Reload the page to try again. If this comes back, download a copy and open a new auto: any others stay in the list.`}</p>
        <div className="acts">
          <button type="button" className="btn lg" onClick={copy}>Download a copy</button>
          <button type="button" className="btn primary lg" onClick={fresh}>Open a new auto</button>
        </div>
      </div>
    );
  }
}
