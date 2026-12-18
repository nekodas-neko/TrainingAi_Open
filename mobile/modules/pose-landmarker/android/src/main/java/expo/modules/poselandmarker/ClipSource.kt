package expo.modules.poselandmarker

// Which sources the module will open. Pure and Android-free.

object ClipSource {
  /**
   * Only a file or a content URI: a clip already on the phone. An http(s) address would make the
   * retriever fetch it over the network, which this module must never do.
   */
  fun isAllowedScheme(scheme: String?): Boolean {
    val s = scheme?.lowercase() ?: return false
    return s == "content" || s == "file"
  }
}
