package ua.opivnochi.metrogo.widget;

import android.content.Context;
import android.content.Intent;
import android.view.View;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;
import java.util.ArrayList;
import java.util.List;
import ua.opivnochi.metrogo.R;

/** Плитки віджета «Вибране»: назва, «попередня …», пари «вагон / двері». */
public class FavWidgetService extends RemoteViewsService {

    @Override
    public RemoteViewsFactory onGetViewFactory(Intent intent) {
        return new Factory(getApplicationContext());
    }

    private static final int[][] PAIRS = {
        { R.id.fav_pair1, R.id.fav_wagon1, R.id.fav_doors1 },
        { R.id.fav_pair2, R.id.fav_wagon2, R.id.fav_doors2 },
        { R.id.fav_pair3, R.id.fav_wagon3, R.id.fav_doors3 },
    };

    private static final class Factory implements RemoteViewsFactory {
        private final Context ctx;
        private List<FavWidgetData.Row> rows = new ArrayList<>();
        private boolean dark;
        private boolean follow;

        Factory(Context ctx) { this.ctx = ctx; }

        @Override public void onCreate() {}
        @Override public void onDestroy() { rows.clear(); }

        @Override
        public void onDataSetChanged() {
            rows = FavWidgetData.rows(ctx);
            dark = FavWidgetData.isDark(ctx);
            follow = FavWidgetData.followsSystem(ctx);
        }

        /** Колір за темою: див. FavWidgetData.color. */
        private void color(RemoteViews v, int id, String method, int light, int darkColor) {
            FavWidgetData.color(v, id, method, light, darkColor, dark, follow);
        }

        @Override public int getCount() { return rows.size(); }

        @Override
        public RemoteViews getViewAt(int position) {
            RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.fav_widget_tile);
            if (position >= rows.size()) return v;
            FavWidgetData.Row r = rows.get(position);
            int lineL = FavWidgetData.lineColor(r.line, false);
            int lineD = FavWidgetData.lineColor(r.line, true);

            color(v, R.id.fav_tile_accent, "setColorFilter", lineL, lineD);
            color(v, R.id.fav_tile_bg, "setColorFilter", FavWidgetData.tileBg(false), FavWidgetData.tileBg(true));

            v.setTextViewText(R.id.fav_name, r.name);
            color(v, R.id.fav_name, "setTextColor", FavWidgetData.text(false), FavWidgetData.text(true));

            boolean hasDir = r.dir != null && !r.dir.isEmpty();
            v.setViewVisibility(R.id.fav_dir, hasDir ? View.VISIBLE : View.GONE);
            if (hasDir) {
                v.setTextViewText(R.id.fav_dir, r.dir);
                color(v, R.id.fav_dir, "setTextColor", FavWidgetData.textDim(false), FavWidgetData.textDim(true));
                // Дуже великий системний шрифт: один рядок, щоб лишилося місце для вагона й дверей
                float font = ctx.getResources().getConfiguration().fontScale;
                v.setInt(R.id.fav_dir, "setMaxLines", font >= 1.8f ? 1 : 2);
            }

            // «Як у системі»: fav_widget_pill має світлий і нічний (drawable-night) варіант
            int pill = follow ? R.drawable.fav_widget_pill
                    : dark ? R.drawable.fav_widget_pill_dark : R.drawable.fav_widget_pill_light;
            int shown = Math.min(r.exits.size(), PAIRS.length);
            v.setViewVisibility(R.id.fav_pairs, shown > 0 ? View.VISIBLE : View.GONE);
            for (int i = 0; i < PAIRS.length; i++) {
                int[] ids = PAIRS[i];
                if (i >= shown) { v.setViewVisibility(ids[0], View.GONE); continue; }
                v.setViewVisibility(ids[0], View.VISIBLE);
                String[] e = r.exits.get(i);
                for (int k = 1; k <= 2; k++) {
                    v.setTextViewText(ids[k], e[k - 1]);
                    color(v, ids[k], "setTextColor", lineL, lineD);
                    v.setInt(ids[k], "setBackgroundResource", pill);
                }
            }

            Intent fill = new Intent();
            fill.putExtra(FavWidgetProvider.EXTRA_STATION, r.slug);
            v.setOnClickFillInIntent(R.id.fav_tile, fill);
            return v;
        }

        @Override public RemoteViews getLoadingView() { return null; }
        @Override public int getViewTypeCount() { return 1; }
        @Override public long getItemId(int position) { return position; }
        @Override public boolean hasStableIds() { return false; }
    }
}
