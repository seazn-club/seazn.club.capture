package com.seazn.capture.engine

import android.app.Activity
import android.app.Application
import android.content.Context
import android.content.Intent
import android.os.Bundle
import com.facebook.react.ReactActivity
import expo.modules.core.interfaces.ApplicationLifecycleListener
import expo.modules.core.interfaces.Package

/**
 * An Open in app link is opened once (N78, N79). Android keeps the intent an activity was FIRST opened with, link and
 * all, and hands it over again whenever it brings the activity back, where it would read as a new tap and open over the
 * match played since. This takes the link off such an intent before anything reads it, so React Native's `getInitialURL`
 * and `expo-linking` see a launch with no link, and JavaScript needs no word of its own for it.
 *
 * Expo finds this class by its file's name (`*Package.kt`) and calls it as the application is created, before any
 * activity is.
 */
class SpentLinkPackage : Package {
  override fun createApplicationLifecycleListeners(context: Context?): List<ApplicationLifecycleListener> =
    listOf(
      object : ApplicationLifecycleListener {
        override fun onCreate(application: Application) = application.registerActivityLifecycleCallbacks(SpentLinks)
      }
    )
}

/**
 * Asked at `onActivityPreCreated` (API 29, minSdk 31), the one place that has the saved state: MainActivity passes null
 * to `super.onCreate`, so Expo's own listeners never see it. The link itself is never logged.
 */
private object SpentLinks : Application.ActivityLifecycleCallbacks {
  override fun onActivityPreCreated(activity: Activity, savedInstanceState: Bundle?) {
    if (activity !is ReactActivity) return
    val intent = activity.intent ?: return
    // Our links are https; a development build's own launch URL is not, and must survive.
    if (intent.data?.scheme != "https") return
    // Brought back from its saved state (a kill, a relaunch), or opened from Recents after Back had closed it. A link
    // that wakes it comes through onNewIntent, on an intent of its own.
    val fromRecents = (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0
    if (savedInstanceState != null || fromRecents) intent.data = null
  }

  override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) = Unit

  override fun onActivityStarted(activity: Activity) = Unit

  override fun onActivityResumed(activity: Activity) = Unit

  override fun onActivityPaused(activity: Activity) = Unit

  override fun onActivityStopped(activity: Activity) = Unit

  override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) = Unit

  override fun onActivityDestroyed(activity: Activity) = Unit
}
