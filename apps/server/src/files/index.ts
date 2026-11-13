import { env } from "../env.ts";
import { createFileStore } from "./store.ts";

/** The deployment's blob store. */
export const fileStore = createFileStore(env.filesDir);
