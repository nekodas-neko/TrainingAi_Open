package expo.modules.homewidgets

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/** The Collection widget draws the four ladders the app sent, and nothing it cannot read. */
class CollectionSnapshotTest {
  private fun snapshot(collection: String?) = """
    {"v":1,"user":"user-one","date":"2026-11-29","updated":"Updated 7:42 am",
     "today":{"scores":[]},"next":null,"nutrition":null${if (collection == null) "" else ",\"collection\":$collection"}}
  """.trimIndent()

  private val four = """
    {"ladders":[
      {"key":"workout","name":"Workouts","progress":"3 of 5","fraction":0.6,"next":"Tank II","art":"tank-2"},
      {"key":"steps","name":"Steps","progress":"4 of 5","fraction":0.8,"next":"Ranger II","art":"ranger-2"},
      {"key":"health","name":"Health logging","progress":"0 of 5","fraction":0,"next":"Cleric II","art":"cleric-2"},
      {"key":"cardio","name":"Cardio sessions","progress":null,"fraction":null,"next":null,"art":null}
    ]}
  """.trimIndent()

  @Test fun `reads the four ladders as the app worded them`() {
    val ladders = WidgetSnapshot.parse(snapshot(four))!!.collection!!.ladders
    assertEquals(listOf("Workouts", "Steps", "Health logging", "Cardio sessions"), ladders.map { it.name })
    assertEquals(WidgetLadder("Workouts", "3 of 5", 0.6, "Tank II", "tank-2"), ladders[0])
    assertEquals(0.0, ladders[2].fraction!!, 0.0)
  }

  @Test fun `a ladder with no merge keeps its name and shows no progress`() {
    val cardio = WidgetSnapshot.parse(snapshot(four))!!.collection!!.ladders[3]
    assertEquals("Cardio sessions", cardio.name)
    assertNull(cardio.progress)
    assertNull(cardio.fraction)
    assertNull(cardio.next)
    assertNull(cardio.art)
  }

  @Test fun `only four ladders are read, and a nameless one is dropped`() {
    val many = """{"ladders":[{"name":""},{"name":"A"},{"name":"B"},{"name":"C"},{"name":"D"},{"name":"E"}]}"""
    assertEquals(listOf("A", "B", "C", "D"), WidgetSnapshot.parse(snapshot(many))!!.collection!!.ladders.map { it.name })
  }

  @Test fun `a snapshot with no collection, or an empty one, has none to draw`() {
    assertNull(WidgetSnapshot.parse(snapshot(null))!!.collection)
    assertNull(WidgetSnapshot.parse(snapshot("""{"ladders":[]}"""))!!.collection)
    assertNull(WidgetSnapshot.parse(snapshot("""{}"""))!!.collection)
  }

  @Test fun `a fraction outside 0 to 1 is clamped`() {
    val over = WidgetSnapshot.parse(snapshot("""{"ladders":[{"name":"A","fraction":3}]}"""))!!.collection!!.ladders[0]
    assertEquals(1.0, over.fraction!!, 0.0)
  }

  @Test fun `a snapshot from before the widget existed still reads, with no collection`() {
    val old = WidgetSnapshot.parse("""{"v":1,"user":"u","date":"2026-10-23","updated":"","today":{"scores":[]}}""")
    assertNotNull(old)
    assertNull(old!!.collection)
  }
}
