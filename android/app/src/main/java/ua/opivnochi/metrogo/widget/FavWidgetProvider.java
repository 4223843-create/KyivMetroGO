package ua.opivnochi.metrogo.widget;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.widget.RemoteViews;
import ua.opivnochi.metrogo.MainActivity;
import ua.opivnochi.metrogo.R;

/**
 * Віджет «Вибране»: плитки станцій у сітці. Розтягується вшир і вниз —
 * плитки, що не влазять у рядок, переходять на наступний (GridView auto_fit).
 */
public class FavWidgetProvider extends AppWidgetProvider {

    static final String EXTRA_STATION = "ua.opivnochi.metrogo.STATION";

    /** Перемальовує всі віджети, наприклад після зміни «Вибраного» в застосунку. */
    public static void refreshAll(Context ctx) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        int[] ids = mgr.getAppWidgetIds(new ComponentName(ctx, FavWidgetProvider.class));
        if (ids.length == 0) return;
        for (int id : ids) mgr.updateAppWidget(id, build(ctx, id));
        mgr.notifyAppWidgetViewDataChanged(ids, R.id.fav_grid);
    }

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        for (int id : ids) mgr.updateAppWidget(id, build(ctx, id));
        mgr.notifyAppWidgetViewDataChanged(ids, R.id.fav_grid);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context ctx, AppWidgetManager mgr, int id, Bundle options) {
        mgr.updateAppWidget(id, build(ctx, id));
    }

    private static RemoteViews build(Context ctx, int widgetId) {
        boolean dark = FavWidgetData.isDark(ctx);
        boolean follow = FavWidgetData.followsSystem(ctx);
        RemoteViews views = new RemoteViews(ctx.getPackageName(), R.layout.fav_widget);
        FavWidgetData.color(views, R.id.fav_bg, "setColorFilter",
                FavWidgetData.widgetBg(false), FavWidgetData.widgetBg(true), dark, follow);
        FavWidgetData.color(views, R.id.fav_empty, "setTextColor",
                FavWidgetData.text(false), FavWidgetData.text(true), dark, follow);

        Intent svc = new Intent(ctx, FavWidgetService.class);
        svc.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId);
        // Тема в адресі: інакше система віддає старий адаптер і плитки лишаються в старій темі
        svc.setData(Uri.parse("metrogo://favwidget/" + widgetId + "/" + (follow ? "system" : dark ? "dark" : "light")));
        views.setRemoteAdapter(R.id.fav_grid, svc);
        views.setEmptyView(R.id.fav_grid, R.id.fav_empty);

        // Плитка → картка станції (slug додає кожна плитка, див. FavWidgetService)
        Intent open = new Intent(ctx, MainActivity.class);
        open.setAction(Intent.ACTION_VIEW);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        views.setPendingIntentTemplate(R.id.fav_grid, PendingIntent.getActivity(
                ctx, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE));

        // Порожній віджет → просто відкрити застосунок
        Intent launch = new Intent(ctx, MainActivity.class);
        launch.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        views.setOnClickPendingIntent(R.id.fav_empty, PendingIntent.getActivity(
                ctx, 1, launch, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        return views;
    }
}
