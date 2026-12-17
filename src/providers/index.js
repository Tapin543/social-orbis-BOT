import { YouTubeProvider } from './youtube.js';
import { InstagramProvider, TikTokProvider } from './apify.js';

/** Build the real providers from config. Disabled ones (no credentials) are skipped by the monitor. */
export function createProviders(config, store) {
  return {
    youtube: new YouTubeProvider({ apiKey: config.youtubeApiKey, store }),
    instagram: new InstagramProvider({
      token: config.apifyToken,
      profileActor: config.apifyInstagramActor,
      postActor: config.apifyInstagramPostActor,
    }),
    tiktok: new TikTokProvider({ token: config.apifyToken, actor: config.apifyTikTokActor }),
  };
}
