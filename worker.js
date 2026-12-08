// bias is a pure static site: the Worker just hands every request to the
// asset store, which serves index.html and the assets/ folder.
export default {
  async fetch(request, env) {
    return env.ASSETS.fetch(request);
  },
};
