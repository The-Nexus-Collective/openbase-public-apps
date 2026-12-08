package one.openbase.calendar

import android.app.Activity
import android.content.Intent
import android.os.Bundle

/** Keeps notification routing inside Calendar's application boundary. */
class NotificationActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val workspace = intent.getStringExtra("workspace")
        val path = intent.getStringExtra("path")
        if (workspace != null && path != null && Push.accepts(this, intent.getLongExtra("sentAt", 0))) {
            val model = (application as CalendarApp).model(demo = false)
            model.engine.openPush(workspace, path)
            startActivity(Intent(this, MainActivity::class.java))
        }
        finish()
    }
}
