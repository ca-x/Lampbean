import { host, mount } from "nsh";
import { Shell } from "./src/Shell";

// The web target runs entirely from the serving origin, including authentication.
mount(() => <Shell clearReader={async () => { await host.call("reader.signOut"); }}/>);
