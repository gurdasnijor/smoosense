/**
 * The import map of every page: what a tab's module gets for the three imports its bundler
 * leaves alone. The addresses are relative to the page, as the viewer's other addresses are.
 */
export const TAB_IMPORTS = {
  imports: {
    react: './kit/react.js',
    'react/jsx-runtime': './kit/jsx-runtime.js',
    'smoosense/kit': './kit/index.js',
  },
}
