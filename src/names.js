// Windows can't have / \ : * ? " < > | in a file name. Instead of dropping them (ws26/27 became "ws2627",
// so the link [[ws26/27]] never found its note again and made a new one every time), each one becomes a
// look-alike that is allowed: the note still reads "ws26/27". Keep this in step with safeName in electron/main.js.
export const LOOKALIKE = { '/': '∕', '\\': '⧵', ':': '꞉', '*': '∗', '?': '？', '"': '″', '<': '‹', '>': '›', '|': 'ǀ' };
export const fileName = (n) => String(n).replace(/[\\/:*?"<>|]/g, (c) => LOOKALIKE[c]);
// what two names are compared by: [[ws26/27]] and the note "ws26∕27" are the same note
export const nameKey = (n) => fileName(n).trim().toLowerCase();
