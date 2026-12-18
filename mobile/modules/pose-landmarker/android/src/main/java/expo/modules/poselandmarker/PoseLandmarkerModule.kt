package expo.modules.poselandmarker

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Matrix
import android.media.MediaMetadataRetriever
import android.net.Uri
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.core.Delegate
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.poselandmarker.PoseLandmarker
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean

// Reads a recorded clip the person picked, finds the body's 33 landmarks in frames sampled at a
// fixed rate, and hands JavaScript the numbers only (#4893). Google's MediaPipe Pose Landmarker
// runs on the CPU in VIDEO mode with a model file bundled in this module's assets.
//
// What this module never does: send anything over the network (it refuses http(s) sources and the
// library asks for no permission), write a file (frames are decoded into memory, scored and
// recycled), or pass a frame to JavaScript. Only the track below leaves this class.
class PoseLandmarkerModule : Module() {
  private val modelAsset = "pose_landmarker_lite.task"
  private val busy = AtomicBoolean(false)
  private val cancelRequested: MutableSet<String> = ConcurrentHashMap.newKeySet()

  private val context: Context
    get() = requireNotNull(appContext.reactContext) { "The app context is not available." }

  override fun definition() = ModuleDefinition {
    Name("PoseLandmarker")

    Function("isAvailable") { true }

    // Asks a running analysis to stop at its next frame. Safe to call for an id that is not running.
    Function("cancelClip") { jobId: String -> cancelRequested.add(jobId) }

    // Rejects through the promise, not by throwing, so JavaScript sees our plain text and a code
    // it can match (a thrown exception arrives wrapped in "Call to function ... has been rejected").
    // The work runs on its own thread: it can take tens of seconds and must not hold the module
    // queue, or a cancel could not get through.
    AsyncFunction("analyseClip") { uri: String, fps: Double, jobId: String, promise: Promise ->
      // The context is read before the flag is taken, so a missing context cannot leave it set.
      val ctx = try {
        context
      } catch (e: Throwable) {
        return@AsyncFunction promise.reject("ERR_POSE_FAILED", "The clip could not be analysed: ${e.javaClass.simpleName}", e)
      }
      val started = SingleRun.launch(
        busy,
        start = { work -> Thread(work, "pose-landmarker").start() },
        onStartFailure = { e ->
          promise.reject("ERR_POSE_FAILED", "The clip could not be analysed: ${e.javaClass.simpleName}", e)
        },
        onFinish = { cancelRequested.remove(jobId) },
      ) {
        try {
          promise.resolve(analyse(ctx, uri, fps, jobId))
        } catch (e: PoseFailure) {
          promise.reject(e.code, e.message, e)
        } catch (e: Throwable) {
          promise.reject("ERR_POSE_FAILED", "The clip could not be analysed: ${e.javaClass.simpleName}", e)
        }
      }
      if (!started) promise.reject("ERR_POSE_BUSY", "A clip is already being analysed.", null)
    }
  }

  private class PoseFailure(val code: String, message: String) : Exception(message)

  private fun analyse(ctx: Context, uriText: String, requestedFps: Double, jobId: String): Map<String, Any> {
    val uri = Uri.parse(uriText)
    if (!ClipSource.isAllowedScheme(uri.scheme)) {
      throw PoseFailure("ERR_POSE_UNSUPPORTED_URI", "Pick a video that is stored on this phone.")
    }
    val fps = FrameStepper.clampFps(requestedFps)

    val retriever = MediaMetadataRetriever()
    try {
      try {
        retriever.setDataSource(ctx, uri)
      } catch (e: Exception) {
        throw PoseFailure("ERR_POSE_UNREADABLE", "That video could not be opened.")
      }
      if (retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_VIDEO) != "yes") {
        throw PoseFailure("ERR_POSE_UNREADABLE", "That file has no video in it.")
      }
      val durationMs = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull()
      if (durationMs == null || durationMs <= 0L) {
        throw PoseFailure("ERR_POSE_UNREADABLE", "That video's length could not be read.")
      }
      if (durationMs > FrameStepper.MAX_CLIP_MS) {
        throw PoseFailure("ERR_POSE_TOO_LONG", "Pick a clip of 30 seconds or less.")
      }
      val rawWidth = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
      val rawHeight = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
      val rotation = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0

      val landmarker = try {
        PoseLandmarker.createFromOptions(
          ctx,
          PoseLandmarker.PoseLandmarkerOptions.builder()
            .setBaseOptions(BaseOptions.builder().setModelAssetPath(modelAsset).setDelegate(Delegate.CPU).build())
            .setRunningMode(RunningMode.VIDEO)
            .setNumPoses(1)
            .build(),
        )
      } catch (e: Exception) {
        throw PoseFailure("ERR_POSE_MODEL", "The pose model could not be loaded.")
      }

      landmarker.use {
        val times = FrameStepper.frameTimesMs(durationMs, fps)
        val frames = ArrayList<Map<String, Any>>(times.size)
        var read = 0
        var widthPx = 0
        var heightPx = 0
        for (tMs in times) {
          if (cancelRequested.contains(jobId)) throw PoseFailure("ERR_POSE_CANCELLED", "Analysis was cancelled.")
          // The container's own timestamp, so a variable-rate clip is read where it says, not by frame count.
          val decoded = retriever.getFrameAtTime(tMs * 1000L, MediaMetadataRetriever.OPTION_CLOSEST) ?: continue
          read++
          val upright = upright(decoded, rawWidth, rawHeight, rotation)
          if (widthPx == 0) {
            widthPx = upright.width
            heightPx = upright.height
          }
          try {
            val image = BitmapImageBuilder(upright).build()
            val result = try {
              landmarker.detectForVideo(image, tMs)
            } finally {
              image.close()
            }
            val pose = result.landmarks().firstOrNull() ?: continue
            val points = pose.map { RawLandmark(it.x(), it.y(), it.visibility().orElse(0f)) }
            TrackShape.frame(tMs, points)?.let { frames.add(it) }
          } finally {
            upright.recycle()
          }
        }
        if (widthPx == 0) {
          // No frame decoded at all: report the picture's size from the tags rather than 0 x 0.
          val (w, h) = Rotation.displaySize(rawWidth, rawHeight, rotation)
          widthPx = w
          heightPx = h
        }
        return mapOf(
          "frameSize" to mapOf("widthPx" to widthPx, "heightPx" to heightPx),
          "track" to frames,
          "durationMs" to durationMs.toDouble(),
          "requestedFps" to fps,
          "framesRead" to read,
          "framesWithPose" to frames.size,
        )
      }
    } finally {
      retriever.release()
    }
  }

  // ARGB_8888 and upright, as the landmarker wants. Recycles the input when it makes a copy.
  private fun upright(decoded: Bitmap, rawWidth: Int, rawHeight: Int, rotation: Int): Bitmap {
    var bitmap = decoded
    val turn = Rotation.correctionDegrees(bitmap.width, bitmap.height, rawWidth, rawHeight, rotation)
    if (turn != 0) {
      val turned = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, Matrix().apply { postRotate(turn.toFloat()) }, true)
      if (turned !== bitmap) bitmap.recycle()
      bitmap = turned
    }
    if (bitmap.config != Bitmap.Config.ARGB_8888) {
      val copy = bitmap.copy(Bitmap.Config.ARGB_8888, false)
      if (copy != null) {
        bitmap.recycle()
        bitmap = copy
      }
    }
    return bitmap
  }
}
