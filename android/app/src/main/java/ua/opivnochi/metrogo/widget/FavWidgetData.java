package ua.opivnochi.metrogo.widget;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.os.Build;
import android.widget.RemoteViews;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/** Збережені для віджета рядки «Вибраного», тема й кольори (ті самі, що в docs/COLORS.md). */
final class FavWidgetData {

    private static final String PREFS = "fav_widget";
    private static final String KEY_ROWS = "rows";
    private static final String KEY_THEME = "theme";

    static final class Row {
        String slug;
        String name;
        String dir;
        String line;
        final List<String[]> exits = new ArrayList<>();
    }

    private FavWidgetData() {}

    static void save(Context ctx, String rowsJson, String theme) {
        prefs(ctx).edit().putString(KEY_ROWS, rowsJson).putString(KEY_THEME, theme).apply();
    }

    static List<Row> rows(Context ctx) {
        List<Row> out = new ArrayList<>();
        try {
            JSONArray arr = new JSONArray(prefs(ctx).getString(KEY_ROWS, "[]"));
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.getJSONObject(i);
                Row r = new Row();
                r.slug = o.optString("slug");
                r.name = o.optString("name");
                r.dir = o.optString("dir");
                r.line = o.optString("line");
                JSONArray ex = o.optJSONArray("exits");
                if (ex != null) {
                    for (int j = 0; j < ex.length(); j++) {
                        JSONArray pair = ex.optJSONArray(j);
                        if (pair != null) r.exits.add(new String[] { pair.optString(0), pair.optString(1) });
                    }
                }
                out.add(r);
            }
        } catch (Exception ignored) {
            // зіпсовані дані — показуємо порожній віджет, застосунок перезапише їх при наступному запуску
        }
        return out;
    }

    /** Темна тема: за вибором у застосунку, а якщо там «як у системі» — за системою. */
    static boolean isDark(Context ctx) {
        String theme = prefs(ctx).getString(KEY_THEME, "system");
        if ("dark".equals(theme)) return true;
        if ("light".equals(theme)) return false;
        int night = ctx.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        return night == Configuration.UI_MODE_NIGHT_YES;
    }

    /**
     * Тема «як у системі» на Android 12+: віджет отримує кольори обох тем і система сама
     * перемикає їх, коли міняється тема телефону, — застосунок відкривати не треба.
     * На старіших Android колір рахується під час оновлення (isDark).
     */
    static boolean followsSystem(Context ctx) {
        String theme = prefs(ctx).getString(KEY_THEME, "system");
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                && !"dark".equals(theme) && !"light".equals(theme);
    }

    /** Колір для методу view (setTextColor, setColorFilter): пара день/ніч або один за темою. */
    static void color(RemoteViews v, int id, String method, int light, int dark, boolean isDark, boolean follow) {
        if (follow && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) v.setColorInt(id, method, light, dark);
        else v.setInt(id, method, isDark ? dark : light);
    }

    // ── Кольори ──
    static int widgetBg(boolean dark) { return dark ? 0xFF2C2C2E : 0xFFD0D0D5; }
    static int tileBg(boolean dark)   { return dark ? 0xFF3A3A3C : 0xFFE0E0E6; }
    static int text(boolean dark)     { return dark ? 0xFFABABAB : 0xFF2C2C2E; }
    static int textDim(boolean dark)  { return dark ? 0xFF8E8E93 : 0xFF636366; }

    /** Колір лінії; у світлій темі — темніший відтінок для цифр (--line-*-text). */
    static int lineColor(String line, boolean dark) {
        if ("red".equals(line))   return dark ? 0xFFC8523A : 0xFFBA4A34;
        if ("blue".equals(line))  return dark ? 0xFF5B9BD5 : 0xFF2C70AD;
        if ("green".equals(line)) return dark ? 0xFF5AAA6A : 0xFF3E794A;
        return 0xFF8E8E93; // закрита станція
    }

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
}
