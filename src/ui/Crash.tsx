import { Component, type ReactNode } from "react";
import { KEYS } from "../store/library";

/** In place of the app when drawing it fails. What failed may be anything the app uses, so this uses none of it but the storage keys and the styles. */
export class Crash extends Component<{ children: ReactNode }, { crashed: boolean }> {
  state = { crashed: false };
  static getDerivedStateFromError() { return { crashed: true }; }

  render() {
    if (!this.state.crashed) return this.props.children;
    let text: string | null = null;
    try { text = localStorage.getItem(KEYS.autos); } catch { /* storage is blocked: there is nothing to save */ }
    const copy = () => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([text!]));
      a.download = "saved-autos.json";
      a.click();
    };
    const fresh = () => { try { localStorage.removeItem(KEYS.open); } catch { /* then none is remembered */ } location.reload(); };
    return (
      <div className="crash" role="alert">
        <h1>KAutos stopped working</h1>
        <p>{text === null ? "Reload the page to try again." : "Your autos are still stored in this browser. Reload the page to try again. If this comes back, download a copy and open a new auto: the others stay in the list."}</p>
        <div className="acts">
          {text !== null && <button type="button" className="btn lg" onClick={copy}>Download a copy</button>}
          <button type="button" className="btn primary lg" onClick={fresh}>Open a new auto</button>
        </div>
      </div>
    );
  }
}
