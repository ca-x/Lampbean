import { context, type Component, type JSX } from "nsh";
import type { Layout, Section } from "./model";

// Native components are supplied by the desktop entry point only. The portable
// NSH browser shell must still build without Rust modules or a WASM toolchain.
export const Desktop = context<{
  Sidebar: Component<{profile: JSX.Element}>;
  Symbol: Component<{name: Section | Layout | "next" | "down" | "dismiss"; size: number; selected?: boolean}>;
  ShelfTitle: Component<{title:string; count:string; cloud:boolean; organize:()=>void}>;
  Search: Component<{value:string; change:(value:string)=>void; placeholder:string; submit:()=>void; focusRef:(focus:()=>void)=>void}>;
} | null>(null);
