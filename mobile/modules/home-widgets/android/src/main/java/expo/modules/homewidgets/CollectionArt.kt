package expo.modules.homewidgets

/**
 * The cat art the Collection widget draws: pre-rendered PNGs in res/drawable-nodpi, made by
 * scripts/build-widget-cat-art.mjs. An AppWidget draws no SVG and the art is behind sign-in, so it
 * is bundled, never fetched. Tier I is not here: a merge never makes one. tests/home-widgets.test.ts
 * keeps this list, the files and the app's art keys the same.
 */
internal object CollectionArt {
  private val drawables = mapOf(
    "tank-2" to R.drawable.home_widget_cat_tank_2,
    "tank-3" to R.drawable.home_widget_cat_tank_3,
    "tank-4" to R.drawable.home_widget_cat_tank_4,
    "tank-5" to R.drawable.home_widget_cat_tank_5,
    "tank-6" to R.drawable.home_widget_cat_tank_6,
    "ranger-2" to R.drawable.home_widget_cat_ranger_2,
    "ranger-3" to R.drawable.home_widget_cat_ranger_3,
    "ranger-4" to R.drawable.home_widget_cat_ranger_4,
    "ranger-5" to R.drawable.home_widget_cat_ranger_5,
    "ranger-6" to R.drawable.home_widget_cat_ranger_6,
    "cleric-2" to R.drawable.home_widget_cat_cleric_2,
    "cleric-3" to R.drawable.home_widget_cat_cleric_3,
    "cleric-4" to R.drawable.home_widget_cat_cleric_4,
    "cleric-5" to R.drawable.home_widget_cat_cleric_5,
    "cleric-6" to R.drawable.home_widget_cat_cleric_6,
    "rogue-2" to R.drawable.home_widget_cat_rogue_2,
    "rogue-3" to R.drawable.home_widget_cat_rogue_3,
    "rogue-4" to R.drawable.home_widget_cat_rogue_4,
    "rogue-5" to R.drawable.home_widget_cat_rogue_5,
    "rogue-6" to R.drawable.home_widget_cat_rogue_6,
  )

  /** The image for a snapshot's art key ("tank-3"), or null for a key this build does not carry. */
  fun resource(key: String?): Int? = key?.let { drawables[it] }
}
