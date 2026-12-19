// Reel maker: not part of this HQ (an add-on for turning photos into video clips with paid AI video models).
// These stand-ins keep the server's routes answering with "off".
const OFF = { error: 'The Reel maker is not part of this HQ' };
export const REEL_DIR = null;
export const providers = () => [];
export const listListings = () => [];
export const listProjects = () => [];
export const getProject = () => null;
export const createProject = () => OFF;
export const saveProject = () => OFF;
export const queueRender = () => OFF;
export const describePhotos = () => OFF;
export const cancelRender = () => OFF;
export const needLook = () => [];
export const renderQueue = () => [];
export const markShot = () => OFF;
export const FAST = false;
export const attachClip = () => OFF;
export const useTake = () => OFF;
export const buildVideo = () => OFF;
export const saveToDrive = () => OFF;
export const tick = () => {};
export const startRenderWorker = () => {};
export const copyToEdits = () => OFF;
export const reelFile = () => null;
