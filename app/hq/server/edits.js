// The Edits app link (open a reel's project in Meta's Edits app) is not part of this HQ.
// Stand-ins: the Edits button never shows (the app path doesn't exist) and renames do nothing.
export const EDITS_APP = '/nonexistent/Edits.app';
const off = () => { const e = new Error('The Edits link is not part of this HQ'); e.code = 'nosetup'; throw e; };
export const projects = async () => off();
export const matchProject = () => null;
export const openForItem = async () => off();
export const dayName = () => null;
export const renamed = () => null;
export const renameForMove = async () => off();
