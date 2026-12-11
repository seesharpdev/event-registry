using System.Collections.Concurrent;
using EventRegistry.Sample.Envelope;
using MassTransit;
using V1 = EventContracts.Orders.V1;
using V2 = EventContracts.Orders.V2;

namespace EventRegistry.Sample.Consumers;

/// <summary>
/// CloudEvents attributes observed by <see cref="OrderCreatedEnvelopeConsumer"/>, by order id.
/// </summary>
public sealed class ObservedEnvelopes
{
    readonly ConcurrentDictionary<Guid, CloudEventAttributes?> _byOrder = new();

    public bool Saw(Guid orderId) => _byOrder.ContainsKey(orderId);

    public CloudEventAttributes? For(Guid orderId) => _byOrder.TryGetValue(orderId, out var attributes) ? attributes : null;

    public void Add(Guid orderId, CloudEventAttributes? attributes) => _byOrder[orderId] = attributes;
}

/// <summary>
/// Reads the CloudEvents attributes from the headers of OrderCreated v1 and v2.
/// The payload is the contract. The envelope is in the headers.
/// </summary>
public sealed class OrderCreatedEnvelopeConsumer :
    IConsumer<V1.OrderCreated>,
    IConsumer<V2.OrderCreated>
{
    readonly ObservedEnvelopes _observed;

    public OrderCreatedEnvelopeConsumer(ObservedEnvelopes observed)
    {
        _observed = observed;
    }

    public Task Consume(ConsumeContext<V1.OrderCreated> context)
    {
        _observed.Add(context.Message.OrderId, CloudEventAttributes.From(context));
        return Task.CompletedTask;
    }

    public Task Consume(ConsumeContext<V2.OrderCreated> context)
    {
        _observed.Add(context.Message.OrderId, CloudEventAttributes.From(context));
        return Task.CompletedTask;
    }
}
