package expo.modules.homewidgets

import android.content.Context
import android.view.View
import android.widget.RemoteViews

// The Collection widget: the four ladders, each with the cat its next merge makes, how far along it
// is, and that cat's picture. Every word comes from the snapshot the app wrote; the art is bundled
// (CollectionArt), so it draws offline and never calls the server. A tap opens the collection screen.
// Before the first sync, or after a sign-out cleared the snapshot, it asks to open the app; a
// snapshot from an earlier day says "Open to update", as the other widgets do.
class CollectionWidgetProvider : BaseWidgetProvider() {
  override fun render(context: Context, snapshot: Snapshot?, stale: Boolean, heightDp: Int): RemoteViews {
    val views = RemoteViews(context.packageName, R.layout.home_widget_collection)
    views.setOnClickPendingIntent(
      R.id.home_widget_root,
      WidgetRender.openApp(context, WidgetRender.REQ_COLLECTION, "collection"),
    )
    val ladders = snapshot?.collection?.ladders
    if (snapshot == null || ladders == null || stale) {
      views.setViewVisibility(R.id.home_widget_collection_body, View.GONE)
      views.setViewVisibility(R.id.home_widget_empty, View.VISIBLE)
      views.setTextViewText(
        R.id.home_widget_empty,
        context.getString(if (snapshot == null || ladders == null) R.string.home_widget_collection_empty else R.string.home_widget_stale),
      )
      views.setTextViewText(R.id.home_widget_updated, "")
      return views
    }
    views.setViewVisibility(R.id.home_widget_collection_body, View.VISIBLE)
    views.setViewVisibility(R.id.home_widget_empty, View.GONE)
    views.setTextViewText(R.id.home_widget_updated, snapshot.updated)
    for ((index, slot) in SLOTS.withIndex()) {
      val ladder = ladders.getOrNull(index)
      views.setViewVisibility(slot.root, if (ladder == null) View.INVISIBLE else View.VISIBLE)
      if (ladder == null) continue
      views.setTextViewText(slot.name, ladder.name)
      views.setTextViewText(slot.next, ladder.next ?: WidgetRender.DASH)
      views.setTextViewText(slot.progress, ladder.progress ?: "")
      views.setProgressBar(slot.bar, 100, percent(ladder.fraction), false)
      val art = CollectionArt.resource(ladder.art)
      if (art == null) {
        views.setViewVisibility(slot.art, View.INVISIBLE)
      } else {
        views.setViewVisibility(slot.art, View.VISIBLE)
        views.setImageViewResource(slot.art, art)
      }
    }
    return views
  }

  private fun percent(fraction: Double?): Int = ((fraction ?: 0.0) * 100).toInt().coerceIn(0, 100)

  private data class Slot(val root: Int, val name: Int, val art: Int, val next: Int, val progress: Int, val bar: Int)

  private companion object {
    val SLOTS = listOf(
      Slot(R.id.home_widget_ladder1, R.id.home_widget_ladder1_name, R.id.home_widget_ladder1_art, R.id.home_widget_ladder1_next, R.id.home_widget_ladder1_progress, R.id.home_widget_ladder1_bar),
      Slot(R.id.home_widget_ladder2, R.id.home_widget_ladder2_name, R.id.home_widget_ladder2_art, R.id.home_widget_ladder2_next, R.id.home_widget_ladder2_progress, R.id.home_widget_ladder2_bar),
      Slot(R.id.home_widget_ladder3, R.id.home_widget_ladder3_name, R.id.home_widget_ladder3_art, R.id.home_widget_ladder3_next, R.id.home_widget_ladder3_progress, R.id.home_widget_ladder3_bar),
      Slot(R.id.home_widget_ladder4, R.id.home_widget_ladder4_name, R.id.home_widget_ladder4_art, R.id.home_widget_ladder4_next, R.id.home_widget_ladder4_progress, R.id.home_widget_ladder4_bar),
    )
  }
}
