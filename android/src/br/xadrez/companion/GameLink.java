package br.xadrez.companion;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;

final class GameLink {
    static PendingIntent notification(Context context, String base, String game) throws Exception {
        Uri.Builder target = Uri.parse(LocalPage.origin(base)).buildUpon().appendPath("");
        if (game != null && !game.isEmpty()) target.appendQueryParameter("jogo", game);
        Intent intent = new Intent(context, MainActivity.class).setData(target.build())
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_IMMUTABLE);
    }
}
