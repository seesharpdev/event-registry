using EventRegistry.Sample;
using EventRegistry.Sample.Consumers;
using EventRegistry.Sample.Envelope;
using MassTransit;
using Microsoft.Extensions.DependencyInjection;

const string source = "/services/orders-service";

var v1Only = new ObservedOrders();
var multi = new ObservedVersions();
var envelopes = new ObservedEnvelopes();

await using var provider = new ServiceCollection()
    .AddSingleton(v1Only)
    .AddSingleton(multi)
    .AddSingleton(envelopes)
    .AddCloudEventsHeaders(source)
    .AddMassTransit(cfg =>
    {
        cfg.AddConsumer<OrderCreatedConsumer>();
        cfg.AddConsumer<OrderCreatedMultiVersionConsumer>();
        cfg.AddConsumer<OrderCreatedEnvelopeConsumer>();
        cfg.UsingInMemory((context, bus) =>
        {
            bus.UseCloudEventsHeaders(context);
            bus.ConfigureEndpoints(context);
        });
    })
    .BuildServiceProvider(true);

var v1 = OrderSamples.LoadV1();
var v2 = OrderSamples.LoadV2();
var busControl = provider.GetRequiredService<IBusControl>();
await busControl.StartAsync();
try
{
    await busControl.Publish(v1);
    await busControl.Publish(v2);
    await WaitUntilAsync(() =>
    {
        if (v1Only.OrderIds.Contains(v2.OrderId))
        {
            return true;
        }

        return v1Only.OrderIds.Contains(v1.OrderId)
            && multi.SawV1(v1.OrderId)
            && multi.SawV2(v2.OrderId)
            && envelopes.Saw(v1.OrderId)
            && envelopes.Saw(v2.OrderId);
    });
}
finally
{
    await busControl.StopAsync();
}

var v1OnlyLine = v1Only.OrderIds.Contains(v1.OrderId) && !v1Only.OrderIds.Contains(v2.OrderId)
    ? "V1-only consumer: received V1"
    : "V1-only consumer: received nothing";
var multiLine = $"Multi-version consumer: received {multi.Received}";
var v1Attributes = envelopes.For(v1.OrderId);
var v2Attributes = envelopes.For(v2.OrderId);
var envelopeLine = $"Envelope headers: {v1Attributes?.Type ?? "none"}, {v2Attributes?.Type ?? "none"}"
    + $" from {v1Attributes?.Source ?? "no source"}";

Console.WriteLine(v1OnlyLine);
Console.WriteLine(multiLine);
Console.WriteLine(envelopeLine);

var showedBoth = v1OnlyLine == "V1-only consumer: received V1"
    && multiLine == "Multi-version consumer: received V1, V2";
var showedEnvelope = envelopeLine == $"Envelope headers: orders.OrderCreated.v1, orders.OrderCreated.v2 from {source}";
Environment.ExitCode = showedBoth && showedEnvelope ? 0 : 1;

static async Task WaitUntilAsync(Func<bool> ready)
{
    var deadline = DateTime.UtcNow.AddSeconds(10);
    while (!ready() && DateTime.UtcNow < deadline)
    {
        await Task.Delay(50);
    }
}
