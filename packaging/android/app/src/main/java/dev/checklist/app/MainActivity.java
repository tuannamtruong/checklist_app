package dev.checklist.app;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONObject;

import java.util.Collections;

/**
 * A WebView, a folder picker, and a bridge between them. That is the whole app
 * — architecture.md §7.2.
 *
 * The page it loads is the same dist/ that a desktop browser runs, copied into
 * assets at build time. Only the adapter underneath differs, and that adapter
 * is the same three methods as every other one.
 */
public class MainActivity extends Activity {

    private static final int PICK_FOLDER = 1;
    /** Reserved by androidx for exactly this: a real origin for local assets. */
    private static final String ORIGIN = "https://appassets.androidplatform.net";
    private static final String START = ORIGIN + "/index.html";

    private WebView web;
    private FolderStore store;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        store = new FolderStore(this);

        // Assets are served at "/" rather than "/assets/", so every path in the
        // page is the one the desktop build already uses.
        WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .setDomain("appassets.androidplatform.net")
                .addPathHandler("/", new MimeCorrectAssetHandler(this))
                .build();

        web = new WebView(this);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        // localStorage holds the device id, the collapse state and which folder
        // this device chose — requirements.md §2.3. Without it the app has no
        // identity and mints a new device on every launch.
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return loader.shouldInterceptRequest(request.getUrl());
            }
        });

        FolderBridge bridge = new FolderBridge(this, store, this::launchPicker,
                json -> runOnUiThread(() -> web.evaluateJavascript(
                        "window.__androidFolderDone && window.__androidFolderDone("
                                + JSONObject.quote(json) + ")", null)));
        web.addJavascriptInterface(bridge, "AndroidFolder");

        // The asynchronous way back, past_decision.md §24: the page posts a request
        // to AndroidFolderChannel and the answer comes back on the proxy that
        // request arrived with — so an answer for a page that reloaded meanwhile
        // goes to a page that is gone. Only the app's own origin gets the object.
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(web, "AndroidFolderChannel",
                    Collections.singleton(ORIGIN),
                    (view, message, origin, isMainFrame, reply) -> {
                        String data = message.getData();
                        if (data == null || !isMainFrame) return;
                        bridge.handle(data, json -> runOnUiThread(() -> reply.postMessage(json)));
                    });
        }

        // chrome://inspect for a debug build, and never for a release one.
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true);
        }

        setContentView(web);
        if (savedInstanceState == null) {
            web.loadUrl(START);
        } else {
            web.restoreState(savedInstanceState);
        }
    }

    private void launchPicker() {
        // Called from the bridge thread; Intents must go out from the UI thread.
        runOnUiThread(() -> {
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION
                    | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                    | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
            startActivityForResult(intent, PICK_FOLDER);
        });
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != PICK_FOLDER || resultCode != RESULT_OK || data == null) return;
        Uri uri = data.getData();
        if (uri == null) return;
        store.remember(uri);
        // Simplest way to re-run folder-choice.ts now that a folder exists —
        // architecture.md §4's flowchart starts again from the top.
        web.loadUrl(START);
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        web.saveState(outState);
    }

    @Override
    public void onBackPressed() {
        // The app is hash-routed (X-7), so Back walks the routes before it
        // leaves the app — which is what a phone user expects of a page.
        if (web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }
}
