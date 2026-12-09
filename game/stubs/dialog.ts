// The game pops modal dialogs (e.g. "X was killed in a gang clash!"). We record them as events.
export type DialogListener = (text: string) => void;
let listener: DialogListener = () => {};
export function setDialogListener(fn: DialogListener): void {
  listener = fn;
}
export function dialogBoxCreate(txt: unknown): void {
  listener(String(txt));
}
