using EventContracts.Orders.V2;
using EventRegistry.Sample.Consumers;
using MassTransit;
using MassTransit.Testing;
using Microsoft.Extensions.DependencyInjection;
using V1 = EventContracts.Orders.V1;

namespace EventRegistry.Sample.Tests;

public class OrderCreatedHarnessTests
{
    [Fact]
    public async Task V1_consumer_receives_deserialized_sample()
    {
        var message = SampleOrder.LoadV1();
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
        var message = new OrderCreated(
            OrderId: Guid.Parse("f9b3d7e2-4c8a-4a1b-8d3f-9e7c2b1a5f6d"),
            CustomerId: Guid.Parse("c8b7a6d5-e4f3-2a1b-0c9d-8e7f6a5b4c3d"),
            TotalAmount: 299.97m,
            Currency: "USD",
            CreatedAt: DateTimeOffset.Parse("2026-03-06T14:30:00Z"),
            Items:
            [
                new OrderCreatedItem(
                    Guid.Parse("22222222-3333-4444-5555-666666666666"),
                    3,
                    99.99m)
            ],
            ShippingAddress: null,
            CustomerEmail: null);

        await using var provider = CreateHarness(out var observed);
        var harness = provider.GetRequiredService<ITestHarness>();
        await harness.Start();

        await harness.Bus.Publish(message);

        Assert.True(await harness.Published.Any<OrderCreated>(
            published => published.Context.Message.OrderId == message.OrderId));

        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(1));
        var sawV1 = await harness.GetConsumerHarness<OrderCreatedConsumer>()
            .Consumed.Any<V1.OrderCreated>(timeout.Token);

        Assert.False(sawV1);
        Assert.DoesNotContain(message.OrderId, observed.OrderIds);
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
}
