// In-memory provider for the demo script and tests. Videos are keyed by handle.
import { normalizeHandle } from '../platforms.js';

export class MockProvider {
  enabled = true;

  constructor(platform) {
    this.platform = platform;
    this.byHandle = new Map();
    this.failNext = null;
  }

  addVideo(handle, video) {
    const key = normalizeHandle(handle);
    const v = {
      platform: this.platform,
      description: '',
      likes: null,
      comments: null,
      authorHandle: handle,
      ...video,
    };
    if (!this.byHandle.has(key)) this.byHandle.set(key, []);
    this.byHandle.get(key).push(v);
    return v;
  }

  setViews(videoId, views) {
    for (const list of this.byHandle.values()) {
      for (const v of list) if (v.videoId === videoId) v.views = views;
    }
  }

  async fetchRecent(handles) {
    if (this.failNext) {
      const error = this.failNext;
      this.failNext = null;
      return handles.map((handle) => ({ handle, videos: [], error }));
    }
    return handles.map((handle) => ({
      handle,
      videos: structuredClone(this.byHandle.get(normalizeHandle(handle)) ?? []),
    }));
  }

  async fetchByRefs(refs) {
    const all = [...this.byHandle.values()].flat();
    return refs.map((r) => all.find((v) => v.videoId === r.videoId)).filter(Boolean).map((v) => structuredClone(v));
  }
}
