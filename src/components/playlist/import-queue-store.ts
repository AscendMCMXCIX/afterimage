import { importPlaylistAction, libraryChangedAction } from "@/server/actions/playlists";
import { createImportQueue } from "@/lib/import-queue";
import { browserSyncEnv, createImportQueueSync } from "@/lib/import-queue-sync";
import { onLocalWorkCleared } from "@/lib/local-work";
import { reportClientEvent } from "@/lib/client-events";

/*
  The one import queue of this page (src/lib/import-queue.ts), kept across reloads and shared with
  the person's other tabs (src/lib/import-queue-sync.ts). Read by the Import page's rows
  (src/components/playlist/import-button.tsx); loaded on any other page only when there is
  unfinished work stored (src/components/playlist/import-queue-resume.tsx). Signing out forgets it.
*/

export const importQueue = createImportQueueSync(
  createImportQueue({
    // The owner tag goes with each import, so a tab left open on another account's queue can't
    // import into the account signed in now (it is answered "session_changed").
    importPlaylist: (input) => importPlaylistAction({ ...input, ...ownerField() }),
    libraryChanged: () => libraryChangedAction(),
    onSessionChanged: () => importQueue.detach(),
    onLostAnswer: (code) => reportClientEvent(code === "timeout" ? "action_timeout" : "action_network", { code }),
  }),
  browserSyncEnv(),
);

function ownerField(): { owner?: string } {
  const owner = importQueue.currentOwner();
  return owner ? { owner } : {};
}

onLocalWorkCleared(() => importQueue.detach());
