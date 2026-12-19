// Launcher for the HQ server under launchd.
// Google Drive (File Provider) keeps files "dataless" until opened. Background processes started by launchd
// are not allowed to download them by default and get EDEADLK (-11). This turns that on for the process,
// then replaces itself with: node server/index.js
#include <stdio.h>
#include <unistd.h>
#include <sys/resource.h>

int main(int argc, char *argv[]) {
  if (argc < 2) { fprintf(stderr, "usage: hq-server /path/to/node script.js\n"); return 2; }
  if (setiopolicy_np(IOPOL_TYPE_VFS_MATERIALIZE_DATALESS_FILES, IOPOL_SCOPE_PROCESS, IOPOL_MATERIALIZE_DATALESS_FILES_ON) != 0)
    perror("setiopolicy_np");
  execv(argv[1], &argv[1]);
  perror("execv");
  return 1;
}
