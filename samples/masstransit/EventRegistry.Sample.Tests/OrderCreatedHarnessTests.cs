using EventRegistry.Sample;
using EventRegistry.Sample.Consumers;
using MassTransit;
using MassTransit.Testing;
using Microsoft.Extensions.DependencyInjection;
using V1 = EventContracts.Orders.V1;
using V2 = EventContracts.Orders.V2;

namespace EventRegistry.Sample.Tests;

public class OrderCreatedHarnessTests
{
    [Fact]
    public async Task V1_consumer_receives_deserialized_sample()
    {
        var message = OrderSamples.LoadV1();
        await using var provider = CreateHarness(out var observed);
        var harness = provider.GetRequiredService<ITestHarness>();
        await harness.Start();

        await harness.Bus.Publish(message);

        Assert.True(await harness.Consumed.Any<V1.OrderCreated>(
            received => received.Context.Message.OrderId == message.OrderId));
        Assert.Contains(message.OrderId, observed.OrderIds);
    }

    [Fact]
    public async Task V1_consumer_does_not_receive_v2()
    {
        var message = OrderSamples.LoadV2();

        await using var provider = CreateHarness(out var observed);
        var harness = provider.GetRequiredService<ITestHarness>();
        await harness.Start();

        await harness.Bus.Publish(message);

        Assert.True(await harness.Published.Any<V2.OrderCreated>(
            published => published.Context.Message.OrderId == message.OrderId));

        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(1));
        var sawV1 = await harness.GetConsumerHarness<OrderCreatedConsumer>()
            .Consumed.Any<V1.OrderCreated>(timeout.Token);

        Assert.False(sawV1);
        Assert.DoesNotContain(message.OrderId, observed.OrderIds);
    }

    [Fact]
    public async Task Multi_version_consumer_receives_v1_and_v2()
    {
        var v1 = OrderSamples.LoadV1();
        var v2 = OrderSamples.LoadV2();
        await using var provider = CreateMultiHarness(out var observed);
        var harness = provider.GetRequiredService<ITestHarness>();
        await harness.Start();

        await harness.Bus.Publish(v1);
        await harness.Bus.Publish(v2);

        var consumer = harness.GetConsumerHarness<OrderCreatedMultiVersionConsumer>();
        Assert.True(await consumer.Consumed.Any<V1.OrderCreated>(
            received => received.Context.Message.OrderId == v1.OrderId));
        Assert.True(await consumer.Consumed.Any<V2.OrderCreated>(
            received => received.Context.Message.OrderId == v2.OrderId));
        Assert.True(observed.SawV1(v1.OrderId));
        Assert.True(observed.SawV2(v2.OrderId));
    }

    static ServiceProvider CreateHarness(out ObservedOrders observed)
    {
        var orders = new ObservedOrders();
        observed = orders;
        return new ServiceCollection()
            .AddSingleton(orders)
            .AddMassTransitTestHarness(cfg => cfg.AddConsumer<OrderCreatedConsumer>())
            .BuildServiceProvider(true);
    }

    static ServiceProvider CreateMultiHarness(out ObservedVersions observed)
    {
        var versions = new ObservedVersions();
        observed = versions;
        return new ServiceCollection()
            .AddSingleton(versions)
            .AddMassTransitTestHarness(cfg => cfg.AddConsumer<OrderCreatedMultiVersionConsumer>())
            .BuildServiceProvider(true);
    }
}
