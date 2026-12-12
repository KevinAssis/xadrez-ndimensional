package br.xadrez.companion;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;

final class GameLink {
    static Intent browser(String base, String game) throws Exception {
        Uri.Builder url = Uri.parse(LocalPage.origin(base)).buildUpon().appendPath("");
        if (game != null && !game.isEmpty()) url.appendQueryParameter("jogo", game);
        return new Intent(Intent.ACTION_VIEW, url.build()).addCategory(Intent.CATEGORY_BROWSABLE);
    }

    static PendingIntent notification(Context context, String base, String game) throws Exception {
        return PendingIntent.getActivity(context, 0, browser(base, game), PendingIntent.FLAG_IMMUTABLE);
    }
}
