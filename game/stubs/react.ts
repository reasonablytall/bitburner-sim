// BitNode.tsx builds JSX descriptions we never render.
const React = {
  createElement: (..._args: unknown[]) => null,
  Fragment: "Fragment",
};
export default React;
export const createElement = React.createElement;
export const Fragment = React.Fragment;
