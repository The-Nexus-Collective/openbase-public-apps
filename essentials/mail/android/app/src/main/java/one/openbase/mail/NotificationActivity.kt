package one.openbase.mail

import android.app.Activity
import android.content.Intent
import android.os.Bundle

/** Only Mail's notification PendingIntent can open this activity. */
class NotificationActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val workspace = intent.getStringExtra("workspace")
        val path = intent.getStringExtra("path")
        if (workspace != null && path != null && Push.accepts(this, intent.getLongExtra("sentAt", 0))) {
            val model = (application as MailApp).model(demo = false)
            model.engine.openPush(workspace, path)
            startActivity(Intent(this, MainActivity::class.java))
        }
        finish()
    }
}
