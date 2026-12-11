using EventRegistry.Sample;

namespace EventRegistry.Sample.Tests;

public class SamplePayloadTests
{
    [Fact]
    public void OrderCreated_v1_sample_deserializes()
    {
        var message = OrderSamples.LoadV1();

        Assert.Equal(Guid.Parse("d8a4c3f2-9b8e-4f4a-9c2b-1c2f3a4b5c6d"), message.OrderId);
        Assert.Equal("EUR", message.Currency);
        Assert.Equal(2, message.Items.Count);
    }
}
