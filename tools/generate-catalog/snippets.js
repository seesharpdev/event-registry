/**
 * Example text shown next to an event: the envelope, the headers, and the C# a consumer writes.
 */

const { DEFAULT_NAMESPACE } = require('../generate-contracts/defaults');
const { renderContract } = require('../generate-contracts/dotnet-generator');
const { buildEnvelope } = require('../validate-envelope');

/** CloudEvents attribute names in the order the structured form lists them, data excluded. */
const HEADER_PREFIX = 'cloudEvents_';

/**
 * The payload wrapped in the structured CloudEvents envelope, as JSON text.
 * @param {{ domain: string, eventName: string, version: string, owner: string }} event
 * @param {object} data
 * @returns {{ envelope: object, json: string }}
 */
function envelopeExample(event, data) {
  const envelope = buildEnvelope(event, data);
  return { envelope, json: JSON.stringify(envelope, null, 2) };
}

/**
 * The same attributes as the message headers that travel with the payload.
 * @param {object} envelope Result of buildEnvelope
 * @returns {string}
 */
function headersExample(envelope) {
  return Object.entries(envelope)
    .filter(([name]) => name !== 'data')
    .map(([name, value]) => `${HEADER_PREFIX}${name}: ${value}`)
    .join('\n');
}

/**
 * The generated contract type, exactly as the EventContracts package contains it.
 * @param {object} schema
 * @param {string} domain
 * @param {string} version
 * @returns {{ code: string, contract: object }}
 */
function contractExample(schema, domain, version) {
  const { contractDef, code } = renderContract(schema, domain, version);
  // The templates are written with the line endings of the checkout. A page wants LF.
  return { code: code.replace(/\r\n?/g, '\n').trim(), contract: contractDef };
}

/**
 * Class name of the consumer snippet. The consumer generator uses the same form,
 * {EventName}Consumer, for its classes.
 * @param {{ className: string }} contract
 * @returns {string}
 */
function consumerClassName(contract) {
  return `${contract.className}Consumer`;
}

/**
 * A minimal MassTransit consumer for the contract. Not the full generated consumer project:
 * that has logging and a TODO, which hides the part a reader looks for.
 * @param {{ namespace: string, className: string, eventType: string }} contract
 * @returns {string}
 */
function consumerExample(contract) {
  const { namespace, className, eventType } = contract;
  return `using ${DEFAULT_NAMESPACE};
using ${namespace};
using MassTransit;

public class ${consumerClassName(contract)} : IConsumer<${className}>
{
    public Task Consume(ConsumeContext<${className}> context)
    {
        ${className} message = context.Message;

        // The CloudEvents attributes arrive as message headers.
        if (context.Headers.TryGetHeader(CloudEventsHeaders.Type, out var type))
        {
            // type is "${eventType}"
        }

        return Task.CompletedTask;
    }
}`;
}

module.exports = {
  consumerClassName,
  consumerExample,
  contractExample,
  envelopeExample,
  headersExample
};
