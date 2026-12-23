// Names shared by the demo banner and the tour of the demo (PILOT-F11). Without "use client", so server and client
// modules can import them.

/** The `data-tour` of the demo banner, where the last step of a tour points. */
export const DEMO_BANNER_TARGET = "demo-banner";

/** The window event that "Show me around" of the demo banner sends: the tour of the page starts again at step 1. */
export const SHOW_AROUND_EVENT = "demo:show-around";
