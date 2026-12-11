using System.Collections.Concurrent;
using MassTransit;
using V1 = EventContracts.Orders.V1;
using V2 = EventContracts.Orders.V2;

namespace EventRegistry.Sample.Consumers;

/// <summary>
/// Versions observed by <see cref="OrderCreatedMultiVersionConsumer"/>.
/// </summary>
public sealed class ObservedVersions
{
    readonly ConcurrentDictionary<Guid, byte> _v1 = new();
    readonly ConcurrentDictionary<Guid, byte> _v2 = new();

    public void AddV1(Guid orderId) => _v1.TryAdd(orderId, 0);

    public void AddV2(Guid orderId) => _v2.TryAdd(orderId, 0);

    public bool SawV1(Guid orderId) => _v1.ContainsKey(orderId);

    public bool SawV2(Guid orderId) => _v2.ContainsKey(orderId);

    public string Received => (_v1.IsEmpty, _v2.IsEmpty) switch
    {
        (false, false) => "V1, V2",
        (false, true) => "V1",
        (true, false) => "V2",
        _ => "nothing"
    };
}

/// <summary>
/// Consumes OrderCreated v1 and v2. MassTransit treats the two records as
/// different message types, so one class implements both interfaces.
/// </summary>
public sealed class OrderCreatedMultiVersionConsumer :
    IConsumer<V1.OrderCreated>,
    IConsumer<V2.OrderCreated>
{
    readonly ObservedVersions _observed;

    public OrderCreatedMultiVersionConsumer(ObservedVersions observed)
    {
        _observed = observed;
    }

    public Task Consume(ConsumeContext<V1.OrderCreated> context)
    {
        _observed.AddV1(context.Message.OrderId);
        return Task.CompletedTask;
    }

    public Task Consume(ConsumeContext<V2.OrderCreated> context)
    {
        _observed.AddV2(context.Message.OrderId);
        return Task.CompletedTask;
    }
}
