package ua.opivnochi.metrogo.widget;

import android.content.Context;
import android.content.Intent;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Міст між застосунком і віджетом «Вибране».
 * update({ rows, theme }) — застосунок передає готові рядки «Вибраного» (JSON) і тему.
 * Подія «openStation» { slug } — людина торкнулася плитки у віджеті.
 */
@CapacitorPlugin(name = "FavWidget")
public class FavWidgetPlugin extends Plugin {

    @Override
    public void load() {
        // Застосунок запустили дотиком по віджету: подія чекає, доки JS підпишеться
        deliverStation(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        deliverStation(intent);
    }

    private void deliverStation(Intent intent) {
        if (intent == null) return;
        String slug = intent.getStringExtra(FavWidgetProvider.EXTRA_STATION);
        if (slug == null || slug.isEmpty()) return;
        intent.removeExtra(FavWidgetProvider.EXTRA_STATION); // щоб поворот екрана не відкривав картку вдруге
        JSObject data = new JSObject();
        data.put("slug", slug);
        notifyListeners("openStation", data, true);
    }

    @PluginMethod
    public void update(PluginCall call) {
        Context ctx = getContext();
        FavWidgetData.save(ctx, call.getString("rows", "[]"), call.getString("theme", "system"));
        FavWidgetProvider.refreshAll(ctx);
        call.resolve();
    }
}
