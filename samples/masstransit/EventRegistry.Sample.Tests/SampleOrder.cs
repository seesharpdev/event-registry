using System.Text.Json;
using EventContracts.Orders.V1;

namespace EventRegistry.Sample.Tests;

static class SampleOrder
{
    static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    public static OrderCreated LoadV1()
    {
        var json = File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "order-created-v1.json"));
        return JsonSerializer.Deserialize<OrderCreated>(json, JsonOptions)
            ?? throw new InvalidOperationException("OrderCreated v1 sample deserialized to null.");
    }
}
