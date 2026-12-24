import { forecast, type ForecastRequest } from './forecast';
self.onmessage = ({ data }: MessageEvent<ForecastRequest>) => self.postMessage(forecast(data));
