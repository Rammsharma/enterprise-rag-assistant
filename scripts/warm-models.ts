/** Downloads and caches the local models. Used in the Docker build so the first request is fast. */
import "./_env";
import { warmUpModels } from "../lib/models";

warmUpModels()
  .then(() => console.log("Models cached."))
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
