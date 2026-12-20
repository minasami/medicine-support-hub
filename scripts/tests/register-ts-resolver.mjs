/** Registers the extensionless-import resolver for `node --experimental-strip-types --import ...`. */
import { register } from "node:module";
register("./ts-resolver.mjs", import.meta.url);
