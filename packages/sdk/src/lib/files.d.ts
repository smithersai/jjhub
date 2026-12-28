// Files imported as text, or as the path of an embedded copy.
declare module "*.sql" {
  const text: string;
  export default text;
}
declare module "*.data" {
  const path: string;
  export default path;
}
declare module "*.wasm" {
  const path: string;
  export default path;
}
declare module "*.tar.gz" {
  const path: string;
  export default path;
}
