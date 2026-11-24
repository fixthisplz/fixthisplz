/* Package entry: importing it runs the loader (spec 6.3, "entry" chunk), exactly like the plugin's classic loader.js:
 * it reads window.fixThisPlzConfig, installs the console and network buffers and adds the button. The reporter, the
 * annotation editor and the DOM capture are split into chunks loaded on demand. Step 4 replaces this with init(). */
import "./loader.js";

export type { ButtonConfig, DialogConfig, FixThisPlzConfig } from "./config.js";
