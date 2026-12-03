import { createHandler } from "./handler.ts";

Deno.serve(createHandler({
  fetch: (...args) => fetch(...args),
  env: (name) => Deno.env.get(name),
  now: () => new Date(),
}));
