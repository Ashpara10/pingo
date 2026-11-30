import { Logging, LogLevel } from 'mediabunny';
import { remuxMov } from './remux-core';
self.onmessage = async (event: MessageEvent<{ file: File }>) => {
  try {
    Logging.level = LogLevel.Silent;
    let lastPercent = -1;
    const blob = await remuxMov(event.data.file, progress => {
      const percent = Math.floor(progress * 100);
      if (percent > lastPercent) { lastPercent = percent; self.postMessage({ progress: percent / 100 }); }
    });
    self.postMessage({ blob });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'MP4 copy failed. Original remains available.' });
  }
};
