using System.ComponentModel;
using System.IO.Pipes;
using System.Text;
using System.Text.Json;
using System.Windows;
using System.Windows.Threading;

namespace GADSA.CyberTimer.CustomerShell;

/// <summary>
/// Full-screen managed Windows customer lock shell.
/// Listens on the AgentService named pipe: hides when an authorised session is active,
/// and restores full-screen lock immediately when time expires or a LOCK command arrives.
/// REQUIRES WINDOWS TESTING: Validate multi-monitor coverage and Assigned Access / standard user shell behavior on Windows 10/11.
/// </summary>
public partial class MainWindow : Window
{
    private const string ShellPipeName = "GADSA_CYBERTIMER_SHELL_IPC";
    private readonly DispatcherTimer _clockTimer;
    private bool _allowClose;

    public MainWindow()
    {
        InitializeComponent();

        _clockTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };
        _clockTimer.Tick += (_, _) => ClockText.Text = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss");
        _clockTimer.Start();

        _ = Task.Run(ListenToAgentServiceAsync);
    }

    private void Window_Closing(object? sender, CancelEventArgs e)
    {
        // Prevents customers from dismissing the lock screen via Alt+F4 while locked.
        if (!_allowClose)
        {
            e.Cancel = true;
        }
    }

    private async Task ListenToAgentServiceAsync()
    {
        while (true)
        {
            try
            {
                using var server = new NamedPipeServerStream(ShellPipeName, PipeDirection.In);
                await server.WaitForConnectionAsync();
                var buffer = new byte[4096];
                var read = await server.ReadAsync(buffer);
                if (read <= 0) continue;

                var json = Encoding.UTF8.GetString(buffer, 0, read);
                using var doc = JsonDocument.Parse(json);
                var action = doc.RootElement.GetProperty("action").GetString();
                var banner = doc.RootElement.TryGetProperty("banner", out var b) ? b.GetString() : null;

                Dispatcher.Invoke(() =>
                {
                    if (action == "UNLOCK")
                    {
                        Hide();
                    }
                    else if (action == "LOCK")
                    {
                        if (!string.IsNullOrWhiteSpace(banner))
                            WelcomeMessageText.Text = banner;
                        Show();
                        Activate();
                        Topmost = true;
                    }
                });
            }
            catch
            {
                await Task.Delay(500);
            }
        }
    }
}
