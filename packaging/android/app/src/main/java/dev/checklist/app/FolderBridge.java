package dev.checklist.app;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.util.Base64;
import android.webkit.JavascriptInterface;

import androidx.documentfile.provider.DocumentFile;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.FileNotFoundException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The Android implementation of the same four methods every other adapter
 * implements: list, read, write, remove. Everything above this class is the
 * shared TypeScript core, unchanged — src/adapters/android-folder.ts is the
 * other side.
 *
 * A picture (P-1 to P-8) lives one level down, in pictures/, and crosses the
 * bridge as base64 because the bridge carries strings. It is the only kind of
 * file remove will touch.
 *
 * A @JavascriptInterface call runs off Android's UI thread but is synchronous
 * for the page: its JavaScript thread waits until Java returns, handling no tap
 * and painting no frame meanwhile. So the four folder methods return at once and
 * do their work on one executor — one, so writes keep their order — and the
 * answer goes back as a message: architecture.md §7.2, past_decision.md §24.
 *
 * The folder is listed with one DocumentsContract query per directory and the
 * result kept, rather than through DocumentFile, whose every getter is a query
 * of its own — a cross-process call into the provider.
 */
public class FolderBridge {

    /**
     * Only the app's own files are ever touched, whatever else is in the folder.
     * This is the same name `src/core/op-log.ts` spells, and the id is always 8
     * hex characters because a device is never identified by a name its owner
     * typed — two devices called "phone" would then share one path.
     */
    private static final String NAME_PATTERN = "checklist\\.[0-9a-f]{8}\\.(ops|perf)\\.jsonl";

    /** The one directory the app opens, and the helper's segment rule for what is in it. */
    private static final String PICTURES = "pictures";
    private static final String PICTURE_PATTERN = "pictures/[A-Za-z0-9_-][A-Za-z0-9._-]{0,119}";

    /**
     * No registered type maps to .jsonl, and a provider is entitled to append an
     * extension matching whatever type it is given. Octet-stream is the one that
     * leaves the name alone; the write path checks anyway.
     */
    private static final String MIME = "application/octet-stream";

    /** What a document tree opens as, for the file app that shows it — X-15. */
    private static final String DIR_MIME = "vnd.android.document/directory";

    /** How an answer goes back to the page. */
    interface Reply {
        void send(String json);
    }

    private final Context context;
    private final FolderStore store;
    private final Runnable pickFolder;
    private final Reply fallback;
    private final ExecutorService work = Executors.newSingleThreadExecutor();

    FolderBridge(Context context, FolderStore store, Runnable pickFolder, Reply fallback) {
        this.context = context.getApplicationContext();
        this.store = store;
        this.pickFolder = pickFolder;
        this.fallback = fallback;
    }

    private DocumentFile dir() {
        Uri uri = store.getFolderUri();
        if (uri == null) return null;
        DocumentFile dir = DocumentFile.fromTreeUri(context, uri);
        return dir != null && dir.canRead() ? dir : null;
    }

    @JavascriptInterface
    public boolean hasFolder() {
        return dir() != null;
    }

    /** The folder's own name — code-standard.md §1 forbids showing a built path. */
    @JavascriptInterface
    public String folderName() {
        DocumentFile dir = dir();
        return dir == null ? "" : String.valueOf(dir.getName());
    }

    @JavascriptInterface
    public void pickFolder() {
        pickFolder.run();
    }

    /**
     * X-15. Shows the granted folder in whatever app opens folders on this
     * phone, which on most is the cloud client's own.
     *
     * Unlike the picker, this runs on the calling thread: an activity started
     * from the application context with NEW_TASK needs no UI thread, and doing
     * it here is what lets the failure come back as a string the page can show
     * rather than as an exception nobody is left to catch.
     */
    @JavascriptInterface
    public String openFolder() {
        Uri tree = store.getFolderUri();
        if (tree == null) return "no folder granted";
        try {
            Uri document = DocumentsContract.buildDocumentUriUsingTree(
                    tree, DocumentsContract.getTreeDocumentId(tree));
            Intent view = new Intent(Intent.ACTION_VIEW);
            view.setDataAndType(document, DIR_MIME);
            view.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(view);
            return "";
        } catch (Exception e) {
            // Plenty of phones have no app that views a folder. That is a thing
            // to say, not a crash.
            return "nothing on this phone opens a folder";
        }
    }

    /**
     * The fallback way in, for a WebView without the message listener: the page
     * calls this with a request and gets the answer through evaluateJavascript.
     * Returns at once either way — architecture.md §7.2.
     */
    @JavascriptInterface
    public void request(String json) {
        handle(json, fallback);
    }

    /** Called with one request from either way in; answers on the executor. */
    void handle(String json, Reply reply) {
        work.execute(() -> reply.send(answer(json)));
    }

    private String answer(String json) {
        JSONObject out = new JSONObject();
        try {
            JSONObject request = new JSONObject(json);
            out.put("id", request.getInt("id"));
            String name = request.optString("name");
            String failure = "";
            Object value = JSONObject.NULL;
            switch (request.getString("m")) {
                case "list": value = list(); break;
                case "read": value = orNull(read(name)); break;
                case "write": failure = write(name, request.getString("content")); break;
                case "remove": failure = remove(name); break;
                default: failure = "unknown request";
            }
            out.put("ok", failure.isEmpty());
            if (failure.isEmpty()) out.put("value", value);
            else out.put("error", failure);
        } catch (Exception e) {
            try {
                out.put("ok", false);
                out.put("error", String.valueOf(e.getMessage()));
            } catch (Exception ignored) {
                // put with a string key does not throw.
            }
        }
        return out.toString();
    }

    private static Object orNull(String value) {
        return value == null ? JSONObject.NULL : value;
    }

    /** Every file of ours, with the two stamps the page decides "unchanged" by. */
    private JSONArray list() throws Exception {
        JSONArray out = new JSONArray();
        if (!root()) return out;
        relist();
        for (Map.Entry<String, Entry> e : cache.entrySet()) {
            JSONObject file = new JSONObject();
            file.put("name", e.getKey());
            file.put("size", e.getValue().size);
            file.put("modified", e.getValue().modified);
            out.put(file);
        }
        return out;
    }

    /** @return the file's contents — base64 for a picture — or null when it does not exist yet. */
    private String read(String name) {
        if (!ours(name) || !root()) return null;
        for (int attempt = 0; attempt < 2; attempt++) {
            Entry file = lookup(name, attempt > 0);
            if (file == null) return null;
            try (InputStream in = resolver().openInputStream(file.uri)) {
                if (in == null) return null;
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                byte[] chunk = new byte[8192];
                int n;
                while ((n = in.read(chunk)) != -1) buf.write(chunk, 0, n);
                if (isPicture(name)) return Base64.encodeToString(buf.toByteArray(), Base64.NO_WRAP);
                return buf.toString(StandardCharsets.UTF_8.name());
            } catch (FileNotFoundException e) {
                // The cached document is gone: list again, once.
            } catch (Exception e) {
                // A file mid-download from the provider's client reads as an error.
                // Skipping it costs one cycle and the next poll takes it whole — S-7.
                return null;
            }
        }
        return null;
    }

    /** @return an empty string on success, or a message the page can show. */
    private String write(String name, String content) {
        if (!ours(name)) return "refused: " + name;
        if (!root()) return "no folder granted";
        try {
            byte[] bytes = isPicture(name)
                    ? Base64.decode(content, Base64.NO_WRAP)
                    : content.getBytes(StandardCharsets.UTF_8);
            Entry file = lookup(name, false);
            if (file != null) {
                try {
                    writeTo(file.uri, bytes);
                    return "";
                } catch (FileNotFoundException e) {
                    file = lookup(name, true);
                    if (file != null) {
                        writeTo(file.uri, bytes);
                        return "";
                    }
                }
            }
            Uri created = create(name);
            if (created == null) return "could not create " + name;
            writeTo(created, bytes);
            cache.put(name, new Entry(created, bytes.length, 0));
            return "";
        } catch (Exception e) {
            return String.valueOf(e.getMessage());
        }
    }

    /**
     * "wt" truncates. Without the t, a shorter write leaves the tail of the
     * previous one behind — which S-14's compaction makes a routine case rather
     * than a rare one, since a compacted file is deliberately smaller than the
     * one it replaces.
     */
    private void writeTo(Uri uri, byte[] bytes) throws Exception {
        try (OutputStream out = resolver().openOutputStream(uri, "wt")) {
            if (out == null) throw new FileNotFoundException("could not open " + uri);
            out.write(bytes);
        }
    }

    /**
     * A new file, under its exact name. Providers differ on what they do to a
     * display name, so correct it rather than trusting it: a file under the
     * wrong name is a device writing a path that is not its own, which breaks S-3.
     */
    private Uri create(String name) throws Exception {
        String parent = isPicture(name) ? picturesDir() : rootDoc;
        if (parent == null) return null;
        String fileName = fileName(name);
        Uri created = DocumentsContract.createDocument(
                resolver(), DocumentsContract.buildDocumentUriUsingTree(tree, parent), MIME, fileName);
        if (created == null) return null;
        if (!fileName.equals(displayName(created))) {
            Uri renamed = DocumentsContract.renameDocument(resolver(), created, fileName);
            if (renamed != null) created = renamed;
            if (!fileName.equals(displayName(created))) return null;
        }
        return created;
    }

    /**
     * P-8. A picture only: a remove that could reach a log would undo one
     * writer per file (S-3), so the refusal is here and not only in the page.
     * Removing one that is already gone is not an error.
     */
    private String remove(String name) {
        if (!isPicture(name)) return "refused: " + name;
        if (!root()) return "";
        Entry file = lookup(name, false);
        if (file == null) return "";
        cache.remove(name);
        try {
            return DocumentsContract.deleteDocument(resolver(), file.uri) ? "" : "could not remove " + name;
        } catch (FileNotFoundException e) {
            return "";
        } catch (Exception e) {
            return String.valueOf(e.getMessage());
        }
    }

    // --- The listing and its cache. Touched on the executor thread only. ---

    /** What the last listing said about one file. */
    private static final class Entry {
        final Uri uri;
        final long size;
        final long modified;

        Entry(Uri uri, long size, long modified) {
            this.uri = uri;
            this.size = size;
            this.modified = modified;
        }
    }

    private final Map<String, Entry> cache = new HashMap<>();
    private Uri tree;
    private String rootDoc;
    private String picturesDoc;

    /** False with no folder granted. A new grant drops everything cached about the old one. */
    private boolean root() {
        Uri uri = store.getFolderUri();
        if (uri == null) return false;
        if (!uri.equals(tree)) {
            tree = uri;
            rootDoc = DocumentsContract.getTreeDocumentId(uri);
            picturesDoc = null;
            cache.clear();
        }
        return true;
    }

    /** A name's entry, listing again when the cache does not know it or `fresh` is asked for. */
    private Entry lookup(String name, boolean fresh) {
        Entry known = fresh ? null : cache.get(name);
        if (known != null) return known;
        try {
            relist();
        } catch (Exception e) {
            return null;
        }
        return cache.get(name);
    }

    /** One query for the folder and one for pictures/, instead of a query per getter. */
    private void relist() throws Exception {
        cache.clear();
        picturesDoc = null;
        for (String[] row : children(rootDoc)) {
            String name = row[1];
            if (PICTURES.equals(name) && DIR_MIME.equals(row[2])) picturesDoc = row[0];
            else if (name != null && name.matches(NAME_PATTERN)) cache.put(name, entry(row));
        }
        if (picturesDoc == null) return;
        for (String[] row : children(picturesDoc)) {
            String name = PICTURES + "/" + row[1];
            if (!DIR_MIME.equals(row[2]) && isPicture(name)) cache.put(name, entry(row));
        }
    }

    private Entry entry(String[] row) {
        return new Entry(DocumentsContract.buildDocumentUriUsingTree(tree, row[0]),
                parseLong(row[3]), parseLong(row[4]));
    }

    private static long parseLong(String value) {
        try {
            return value == null ? -1 : Long.parseLong(value);
        } catch (NumberFormatException e) {
            return -1;
        }
    }

    private static final String[] COLUMNS = {
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
            DocumentsContract.Document.COLUMN_SIZE,
            DocumentsContract.Document.COLUMN_LAST_MODIFIED,
    };

    /** A directory's children as id, name, type, size and last-modified — one IPC. */
    private List<String[]> children(String parent) throws Exception {
        List<String[]> rows = new ArrayList<>();
        Uri uri = DocumentsContract.buildChildDocumentsUriUsingTree(tree, parent);
        try (Cursor c = resolver().query(uri, COLUMNS, null, null, null)) {
            if (c == null) return rows;
            while (c.moveToNext()) {
                rows.add(new String[] {
                        c.getString(0), c.getString(1), c.getString(2),
                        c.isNull(3) ? null : c.getString(3),
                        c.isNull(4) ? null : c.getString(4),
                });
            }
        }
        return rows;
    }

    private String displayName(Uri document) {
        try (Cursor c = resolver().query(document,
                new String[] {DocumentsContract.Document.COLUMN_DISPLAY_NAME}, null, null, null)) {
            return c != null && c.moveToFirst() ? c.getString(0) : null;
        } catch (Exception e) {
            return null;
        }
    }

    /** pictures/, created for a write that needs it. */
    private String picturesDir() throws Exception {
        if (picturesDoc == null) relist();
        if (picturesDoc != null) return picturesDoc;
        Uri made = DocumentsContract.createDocument(resolver(),
                DocumentsContract.buildDocumentUriUsingTree(tree, rootDoc),
                DocumentsContract.Document.MIME_TYPE_DIR, PICTURES);
        if (made != null) picturesDoc = DocumentsContract.getDocumentId(made);
        return picturesDoc;
    }

    private ContentResolver resolver() {
        return context.getContentResolver();
    }

    private static boolean isPicture(String name) {
        return name.matches(PICTURE_PATTERN);
    }

    private static boolean ours(String name) {
        return name.matches(NAME_PATTERN) || isPicture(name);
    }

    /** A picture's name inside pictures/, and a log's own name. */
    private static String fileName(String name) {
        return isPicture(name) ? name.substring(PICTURES.length() + 1) : name;
    }
}
