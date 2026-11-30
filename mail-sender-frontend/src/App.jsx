import { useCallback, useEffect, useState } from "react";
import { createClient } from "@supabase/supabase-js";
import "./App.css";

const API_URL = (
  import.meta.env.VITE_API_URL || "http://localhost:3000"
).replace(/\/$/, "");

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

const supabase =
  SUPABASE_URL && SUPABASE_KEY
    ? createClient(SUPABASE_URL, SUPABASE_KEY)
    : null;

function App() {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);

  const [notice, setNotice] = useState("");
  const [noticeType, setNoticeType] = useState("");

  const [logs, setLogs] = useState([]);
  const [loadingLogs, setLoadingLogs] = useState(true);
  const [logsError, setLogsError] = useState("");

  // Fetch email logs directly from Supabase
  const fetchLogs = useCallback(async () => {
    setLoadingLogs(true);
    setLogsError("");

    if (!supabase) {
      setLogsError(
        "Supabase configuration is missing. Please check your frontend .env file."
      );
      setLoadingLogs(false);
      return;
    }

    try {
      const { data, error } = await supabase
        .from("email_logs")
        .select("*")
        .order("created_at", { ascending: false });

      if (error) {
        throw error;
      }

      setLogs(data || []);

      console.log("Email logs loaded:", data);
    } catch (error) {
      console.error("Supabase logs error:", error);

      setLogsError(
        error.message || "Unable to fetch email logs from Supabase."
      );

      setLogs([]);
    } finally {
      setLoadingLogs(false);
    }
  }, []);

  // Load logs when application starts
  useEffect(() => {
    fetchLogs();
  }, [fetchLogs]);

  // Submit request to AI backend
  const handleSubmit = async (e) => {
    e.preventDefault();

    const context = text.trim();

    if (!context) {
      setNotice("Please enter your request.");
      setNoticeType("error");
      return;
    }

    if (sending) return;

    setSending(true);
    setNotice("");
    setNoticeType("");

    try {
      const response = await fetch(`${API_URL}/api/send-email`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ context }),
      });

      // Handle response safely
      const result = await response.json();

      console.log("Backend response:", result);

      if (!response.ok || !result.success) {
        throw new Error(
          result.error ||
            result.details ||
            `Request failed with status ${response.status}`
        );
      }

      setNotice(
        typeof result.data === "string" && result.data.trim()
          ? result.data
          : "Request processed successfully."
      );

      setNoticeType("success");
      setText("");

      // Reload Supabase logs after request
      await fetchLogs();
    } catch (error) {
      console.error("Request error:", error);

      setNotice(
        error.message || "Something went wrong while processing your request."
      );

      setNoticeType("error");
    } finally {
      setSending(false);
    }
  };

  // Format date
  const formatDate = (date) => {
    if (!date) return "N/A";

    const parsedDate = new Date(date);

    if (Number.isNaN(parsedDate.getTime())) {
      return "Invalid date";
    }

    return parsedDate.toLocaleString("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
    });
  };

  return (
    <div className="app">
      {/* Header */}
      <header className="header">
        <div className="header-content">
          <div className="logo">AI</div>

          <div>
            <h1>Email Agent</h1>
            <p>Intelligent email assistant</p>
          </div>
        </div>
      </header>

      <main className="main-container">
        {/* Email Request */}
        <section className="request-card">
          <div className="section-heading">
            <h2>What can I do for you?</h2>
            <p>Describe your email request in simple language.</p>
          </div>

          <form onSubmit={handleSubmit}>
            <label htmlFor="email-request" className="input-label">
              Your request
            </label>

            <textarea
              id="email-request"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Example: Send an email to john@gmail.com telling him that I will attend the meeting tomorrow at 10 AM."
              rows={6}
              disabled={sending}
            />

            <button
              type="submit"
              className="send-button"
              disabled={sending || !text.trim()}
            >
              {sending ? (
                <>
                  <span className="spinner"></span>
                  Processing Request...
                </>
              ) : (
                "Send Request"
              )}
            </button>
          </form>

          {/* Backend Response */}
          {notice && (
            <div className={`notice ${noticeType}`}>
              {notice}
            </div>
          )}
        </section>

        {/* Email Logs */}
        <section className="logs-section">
          <div className="logs-heading">
            <div>
              <h2>Email History</h2>
              <p>Recently processed emails</p>
            </div>

            <button
              type="button"
              className="refresh-button"
              onClick={fetchLogs}
              disabled={loadingLogs}
            >
              {loadingLogs ? "Refreshing..." : "Refresh Logs"}
            </button>
          </div>

          {/* Loading */}
          {loadingLogs && (
            <div className="logs-message">
              <span className="spinner dark-spinner"></span>
              <span>Loading email logs...</span>
            </div>
          )}

          {/* Error */}
          {!loadingLogs && logsError && (
            <div className="logs-message logs-error">
              <h3>Unable to load email logs</h3>
              <p>{logsError}</p>
              <button
                type="button"
                className="retry-button"
                onClick={fetchLogs}
              >
                Try Again
              </button>
            </div>
          )}

          {/* Empty */}
          {!loadingLogs && !logsError && logs.length === 0 && (
            <div className="logs-message">
              <h3>No email logs yet</h3>
              <p>Your sent emails will appear here.</p>
            </div>
          )}

          {/* Log List */}
          {!loadingLogs && !logsError && logs.length > 0 && (
            <div className="logs-list">
              {logs.map((log) => (
                <article className="log-card" key={log.id}>
                  {/* Recipient and status */}
                  <div className="log-top">
                    <div className="log-recipient">
                      <span className="recipient-label">RECIPIENT</span>
                      <h3>{log.mail_id || "Unknown recipient"}</h3>
                    </div>

                    <span
                      className={`status ${
                        log.sent_status ? "sent" : "failed"
                      }`}
                    >
                      {log.sent_status ? "Sent" : "Failed"}
                    </span>
                  </div>

                  {/* Subject */}
                  <div className="log-subject">
                    <span className="field-label">Subject</span>
                    <p>{log.subject || "No subject"}</p>
                  </div>

                  {/* Email Content */}
                  <div className="log-content">
                    <span className="field-label">Email Content</span>
                    <p>{log.content || "No content available"}</p>
                  </div>

                  {/* Error Message */}
                  {!log.sent_status && log.error_message && (
                    <div className="log-error">
                      <strong>Failure reason:</strong>
                      <p>{log.error_message}</p>
                    </div>
                  )}

                  {/* Date */}
                  <div className="log-date">
                    {formatDate(log.created_at)}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      </main>

      {/* Footer */}
      <footer className="footer">
        AI Email Agent &middot; Powered by AI
      </footer>
    </div>
  );
}

export default App;