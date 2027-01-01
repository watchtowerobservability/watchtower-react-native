package dev.watchtower.rn

import android.content.Context
import java.io.File
import java.util.UUID

/**
 * Batches relayed by a paired Wear OS watch, parked on disk until the JS layer takes them (the phone process can be started
 * by the data layer before React Native is up). No Wear dependency here: the optional `watch` source set (see build.gradle.kts)
 * holds the service that calls `put`, so phone builds, Android TV and tests compile without Google Play services.
 */
object WatchInbox {
    private const val MAX_FILES = 200
    private const val MAX_BYTES = 16384
    /** Set by the module while JS listens; called with the batch JSON. */
    @Volatile var onBatch: ((String) -> Unit)? = null

    private fun dir(ctx: Context) = File(ctx.filesDir, "wt-watch-inbox").apply { mkdirs() }

    /** Store one batch (over 16 KiB or over the file cap is dropped) and tell the listener. */
    fun put(ctx: Context, json: String) {
        if (json.length > MAX_BYTES) return
        val d = dir(ctx)
        if ((d.list()?.size ?: 0) >= MAX_FILES) return
        File(d, "${System.currentTimeMillis()}-${UUID.randomUUID()}.json").writeText(json)
        onBatch?.let { f -> drain(ctx).forEach(f) }
    }

    /** Every parked batch, oldest first, deleted as they are returned. */
    fun drain(ctx: Context): List<String> =
        (dir(ctx).listFiles() ?: emptyArray()).sortedBy { it.name }.mapNotNull { f ->
            val s = runCatching { f.readText() }.getOrNull()
            f.delete()
            s
        }

    /** The phone's consent and release, as last sent by JS; the service answers the watch's config request with it. */
    fun config(ctx: Context): String? = ctx.getSharedPreferences("wt_rn", Context.MODE_PRIVATE).getString("watch_cfg", null)
    fun setConfig(ctx: Context, json: String) { ctx.getSharedPreferences("wt_rn", Context.MODE_PRIVATE).edit().putString("watch_cfg", json).apply() }
}
