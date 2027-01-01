package dev.watchtower.rn

import com.google.android.gms.wearable.MessageEvent
import com.google.android.gms.wearable.Wearable
import com.google.android.gms.wearable.WearableListenerService

/**
 * Phone end of the Wear OS relay (enabled with `-Pwatchtower.watch=true`; the app's manifest declares the service, the Expo plugin's `watch: true` does both).
 * `/wt/batch`: a batch from the watch goes to the inbox. `/wt/config-request`: the watch asks for consent and release
 * (answered with `/wt/config`). The watch app's applicationId must equal the phone's so the data layer routes to both.
 */
class WatchtowerWatchService : WearableListenerService() {
    override fun onMessageReceived(e: MessageEvent) {
        when (e.path) {
            "/wt/batch" -> WatchInbox.put(applicationContext, String(e.data, Charsets.UTF_8))
            "/wt/config-request" -> WatchInbox.config(applicationContext)?.let {
                Wearable.getMessageClient(this).sendMessage(e.sourceNodeId, "/wt/config", it.toByteArray(Charsets.UTF_8))
            }
        }
    }
}
