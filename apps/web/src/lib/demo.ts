/** The demo on the project's page (site/demo.html): what would ask for the visitor's own data isn't offered there */
export const inDemo = (): boolean => globalThis.document?.documentElement?.hasAttribute('data-demo') ?? false;
