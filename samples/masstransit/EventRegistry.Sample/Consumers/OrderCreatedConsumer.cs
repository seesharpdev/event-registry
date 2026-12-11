using System.Collections.Concurrent;
using EventContracts.Orders.V1;
using MassTransit;

namespace EventRegistry.Sample.Consumers;

/// <summary>
/// Order ids observed by <see cref="OrderCreatedConsumer"/>.
/// </summary>
public sealed class ObservedOrders
{
    private readonly ConcurrentBag<Guid> _orderIds = new();

    public IReadOnlyCollection<Guid> OrderIds => _orderIds;

    public void Add(Guid orderId) => _orderIds.Add(orderId);
}

/// <summary>
/// Consumes <see cref="OrderCreated"/> version 1 and records the order id.
/// Version 2 is a different CLR type and is not handled here.
/// </summary>
public sealed class OrderCreatedConsumer : IConsumer<OrderCreated>
{
    private readonly ObservedOrders _observed;

    public OrderCreatedConsumer(ObservedOrders observed)
    {
        _observed = observed;
    }

    public Task Consume(ConsumeContext<OrderCreated> context)
    {
        _observed.Add(context.Message.OrderId);
        return Task.CompletedTask;
    }
}
