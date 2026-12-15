import { parentPort, workerData } from "node:worker_threads";
import { tsImport } from "tsx/esm/api";

const { forecast } = await tsImport("../core/src/ponder.ts", import.meta.url);
parentPort.postMessage(forecast(workerData));
