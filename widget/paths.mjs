// A path that the server, the build of the chat page and widget/protocol.ts share (PILOT-F1). Plain JavaScript, so
// widget/vite.config.mts loads it without compiling TypeScript.

/** The address under which the server sends the build of the chat page (public/chat): `base` of the Vite build. */
export const CHAT_ASSETS = "/chat/";
