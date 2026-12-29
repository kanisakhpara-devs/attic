package com.kanishq.attic

import android.content.Intent
import android.os.Bundle
import androidx.activity.enableEdgeToEdge
import java.io.File

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    if (savedInstanceState == null) saveShared(intent)
    super.onCreate(savedInstanceState)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    saveShared(intent)
  }

  /** Text shared from another app becomes an inbox page. The folder matches root() in files.rs. */
  private fun saveShared(intent: Intent?) {
    if (intent?.action != Intent.ACTION_SEND) return
    // Reopening from the recent apps list replays the old share, so skip that.
    if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
    val text = intent.getStringExtra(Intent.EXTRA_TEXT)?.trim()?.take(200_000)
    if (text.isNullOrEmpty()) return
    val inbox = File(dataDir, "attic/inbox").apply { mkdirs() }
    File(inbox, "shared-${System.currentTimeMillis()}.md").writeText("---\ntitle: Shared note\n---\n\n$text\n")
  }
}
