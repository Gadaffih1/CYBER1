using GADSA.CyberTimer.AgentService;

var builder = Host.CreateApplicationBuilder(args);

// Registers the worker as an auto-starting Windows Service (GadsaCyberTimerAgent).
// REQUIRES WINDOWS TESTING: Verify automatic boot startup & Windows Service Recovery actions on Windows 10/11.
builder.Services.AddWindowsService(options =>
{
    options.ServiceName = "GadsaCyberTimerAgent";
});

builder.Services.AddHostedService<AgentWorkerService>();

var host = builder.Build();
host.Run();
