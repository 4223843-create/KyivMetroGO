package ua.opivnochi.metrogo;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import ua.opivnochi.metrogo.widget.FavWidgetPlugin;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(FavWidgetPlugin.class); // віджет «Вибране»
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
