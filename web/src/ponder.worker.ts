import { forecast, type ForecastRequest } from "@core/ponder";

self.onmessage = ({ data }: MessageEvent<ForecastRequest>) => self.postMessage(forecast(data));
