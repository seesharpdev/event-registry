using System.Reflection;
using System.Text.Json;
using V1 = EventContracts.Orders.V1;
using V2 = EventContracts.Orders.V2;

namespace EventRegistry.Sample;

/// <summary>
/// OrderCreated examples from events/orders/OrderCreated, embedded so the
/// sample does not depend on the working directory.
/// </summary>
public static class OrderSamples
{
    static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    public static V1.OrderCreated LoadV1() => Load<V1.OrderCreated>("order-created-v1.json");

    public static V2.OrderCreated LoadV2() => Load<V2.OrderCreated>("order-created-v2.json");

    static T Load<T>(string name)
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(name)
            ?? throw new InvalidOperationException($"Embedded sample '{name}' was not found.");
        return JsonSerializer.Deserialize<T>(stream, JsonOptions)
            ?? throw new InvalidOperationException($"Sample '{name}' deserialized to null.");
    }
}
