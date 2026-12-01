// Stage A, Task 6: the score page's WebView and its clients, rebuilt from the phone overlay spike's WebOverlay
// (branch spike/phone-overlay, `configure`, `Client`, `QuietChrome`), with spec §6.2.9's settings.
package com.seazn.capture.engine.overlay

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.webkit.ConsoleMessage
import android.webkit.JsPromptResult
import android.webkit.JsResult
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient

/**
 * What the score page's web view tells its host, on the main thread. Each names the view it came from, so the host
 * ignores a view it has already replaced. Nothing here carries the page's URL, its title beyond the parsed signal, a
 * console line or a dialog's text.
 */
internal interface OverlayWebEvents {
  /** May a frame go to [url]? Asked for every navigation the page or a server redirect starts. */
  fun follows(view: WebView, mainFrame: Boolean, redirect: Boolean, url: String): Boolean

  /** A main frame started at [url], by any way (a form post, a reload, history included). */
  fun started(view: WebView, url: String)

  fun finished(view: WebView)

  fun title(view: WebView, title: String?)

  /** A main-frame load error, or a main-frame HTTP error. */
  fun failed(view: WebView)

  /** The renderer crashed or was killed: the view is dead and must be replaced. */
  fun rendererGone(view: WebView)
}

/**
 * The score page's web view, set as spec §6.2.9 says: JavaScript on (the page is a web app), no file or content
 * access, no mixed content, no second window, no JavaScript bridge object, a transparent background, every dialog
 * cancelled unseen and every console line swallowed unread (a line could echo the URL and its key).
 */
@SuppressLint("SetJavaScriptEnabled")
internal fun overlayWebView(context: Context, events: OverlayWebEvents): WebView {
  val view = WebView(context)
  view.setBackgroundColor(Color.TRANSPARENT)
  view.settings.apply {
    javaScriptEnabled = true
    // The spike's: the page may keep its own state in storage; the viewport is the page's 1280 x 720.
    domStorageEnabled = true
    useWideViewPort = true
    loadWithOverviewMode = true
    allowFileAccess = false
    allowContentAccess = false
    @Suppress("DEPRECATION")
    allowFileAccessFromFileURLs = false
    @Suppress("DEPRECATION")
    allowUniversalAccessFromFileURLs = false
    mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
    setSupportMultipleWindows(false)
    javaScriptCanOpenWindowsAutomatically = false
    setGeolocationEnabled(false)
  }
  view.webViewClient = OverlayWebClient(events)
  view.webChromeClient = OverlayChromeClient(events)
  return view
}

private class OverlayWebClient(private val events: OverlayWebEvents) : WebViewClient() {
  /** Main frame only (WebView calls it for no other): the host checks the address it landed on. */
  override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) = events.started(view, url.orEmpty())

  override fun onPageFinished(view: WebView, url: String?) = events.finished(view)

  override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
    if (request.isForMainFrame) events.failed(view)
  }

  // The spike's: a main-frame 4xx or 5xx (a key the server no longer takes) fails now, not after the ready wait.
  override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
    if (request.isForMainFrame) events.failed(view)
  }

  /** True refuses: the page never navigates away (spec §6.2.9); only the load's own redirect on Seazn is followed. */
  override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
    !events.follows(view, request.isForMainFrame, request.isRedirect, request.url.toString())

  /** Without this a crashed or killed renderer kills the app, and the stream with it. True: handled. */
  override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
    events.rendererGone(view)
    return true
  }
}

private class OverlayChromeClient(private val events: OverlayWebEvents) : WebChromeClient() {
  override fun onReceivedTitle(view: WebView, title: String?) = events.title(view, title)

  override fun onConsoleMessage(consoleMessage: ConsoleMessage): Boolean = true

  // The view is on a display nobody sees: a dialog could only hang the page or throw on the main thread.
  override fun onJsAlert(view: WebView, url: String?, message: String?, result: JsResult): Boolean = cancel(result)

  override fun onJsConfirm(view: WebView, url: String?, message: String?, result: JsResult): Boolean = cancel(result)

  override fun onJsPrompt(view: WebView, url: String?, message: String?, defaultValue: String?, result: JsPromptResult): Boolean =
    cancel(result)

  override fun onJsBeforeUnload(view: WebView, url: String?, message: String?, result: JsResult): Boolean = cancel(result)

  private fun cancel(result: JsResult): Boolean {
    result.cancel()
    return true
  }
}
